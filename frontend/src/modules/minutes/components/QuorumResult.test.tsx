/** Owner decision MM6-20: an officer can set the quorum result by hand. */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithRouter } from '../../../test/utils';

const { overrideQuorum, clearQuorumOverride, setMeetingQuorum, clearMeetingQuorum, getReminderSettings } = vi.hoisted(
  () => ({
    setMeetingQuorum: vi.fn(),
    clearMeetingQuorum: vi.fn(),
    getReminderSettings: vi.fn(),
    overrideQuorum: vi.fn(),
    clearQuorumOverride: vi.fn(),
  })
);

vi.mock('../services/api', () => ({
  minutesService: { overrideQuorum, clearQuorumOverride, setMeetingQuorum, clearMeetingQuorum, getReminderSettings },
}));
vi.mock('../../../hooks/useTimezone', () => ({ useTimezone: () => 'UTC' }));
vi.mock('react-hot-toast', () => ({ default: { success: vi.fn(), error: vi.fn() } }));

import { QuorumResult } from './QuorumResult';
import type { MeetingMinutes } from '../types/minutes';

const onChanged = vi.fn();

const show = (fields: Partial<MeetingMinutes>, canEdit = true) =>
  renderWithRouter(
    <QuorumResult
      minutes={{ id: 'm-1', quorum_met: false, quorum_count: 4, quorum_required: 6, ...fields } as MeetingMinutes}
      canEdit={canEdit}
      onChanged={onChanged}
    />
  );

const byHand = {
  quorum_met: true,
  quorum_override_reason: 'Two members were missed on the roll.',
  quorum_override_by_name: 'Pat Reyes',
  quorum_override_at: '2026-12-20T18:00:00Z',
};

describe('QuorumResult', () => {
  beforeEach(() => {
    overrideQuorum.mockReset();
    overrideQuorum.mockResolvedValue(undefined);
    clearQuorumOverride.mockReset();
    clearQuorumOverride.mockResolvedValue(undefined);
    setMeetingQuorum.mockReset();
    setMeetingQuorum.mockResolvedValue(undefined);
    clearMeetingQuorum.mockReset();
    clearMeetingQuorum.mockResolvedValue(undefined);
    getReminderSettings.mockReset();
    getReminderSettings.mockResolvedValue({
      quorum_type: 'percentage',
      quorum_threshold: 50,
      quorum_membership: 40,
    });
    onChanged.mockReset();
    onChanged.mockResolvedValue(undefined);
  });

  it('sets the other result with the reason typed', async () => {
    const user = userEvent.setup();
    show({});
    expect(screen.getByText('Not Met (4 of 6 required)')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Set as met' }));
    await user.type(screen.getByLabelText(/Why the calculated result is wrong/), 'Two members were missed.');
    await user.click(screen.getByRole('button', { name: 'Set the result' }));

    await waitFor(() => expect(overrideQuorum).toHaveBeenCalledWith('m-1', true, 'Two members were missed.'));
    await waitFor(() => expect(onChanged).toHaveBeenCalledTimes(1));
  });

  it('asks for a reason before it saves anything', async () => {
    const user = userEvent.setup();
    show({});

    await user.click(screen.getByRole('button', { name: 'Set as met' }));
    await user.click(screen.getByRole('button', { name: 'Set the result' }));

    expect(overrideQuorum).not.toHaveBeenCalled();
  });

  it('says who set it and why, and can go back to the calculation', async () => {
    const user = userEvent.setup();
    show(byHand);
    expect(screen.getByText(/Set by Pat Reyes/)).toHaveTextContent('Two members were missed on the roll.');

    await user.click(screen.getByRole('button', { name: 'Use the calculated result' }));

    // The typed reason goes with the result, so it asks first.
    expect(clearQuorumOverride).not.toHaveBeenCalled();
    const question = await screen.findByRole('dialog', { name: 'Use the calculated result?' });
    await user.click(within(question).getByRole('button', { name: 'Use the calculated result' }));

    await waitFor(() => expect(clearQuorumOverride).toHaveBeenCalledWith('m-1'));
  });

  it('offers either result when there is none', () => {
    show({ quorum_met: null, quorum_count: null, quorum_required: null });
    expect(screen.getByRole('button', { name: 'Set as met' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Set as not met' })).toBeInTheDocument();
  });

  it('shows a reader the result and its reason, with nothing to press', () => {
    show(byHand, false);
    expect(screen.getByText(/Set by Pat Reyes/)).toBeInTheDocument();
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });

  it('says how the number was worked out, and when it is this meeting’s own', () => {
    show({ quorum_basis: '6 members required', quorum_type: 'count', quorum_threshold: 6 }, false);
    expect(screen.getByText('6 members required (this meeting only)')).toBeInTheDocument();
  });

  it('gives this meeting its own number', async () => {
    const user = userEvent.setup();
    show({});

    await user.click(screen.getByRole('button', { name: 'Change the number needed' }));
    expect(await screen.findByRole('radio', { name: 'The department’s: 50% of current members' })).toBeChecked();
    await user.click(screen.getByRole('radio', { name: 'A number of members' }));
    expect(screen.getByRole('button', { name: 'Save and count again' })).toBeDisabled();
    await user.type(screen.getByLabelText(/Members who must attend/), '27');
    await user.click(screen.getByRole('button', { name: 'Save and count again' }));

    await waitFor(() => expect(setMeetingQuorum).toHaveBeenCalledWith('m-1', 'count', 27));
    await waitFor(() => expect(onChanged).toHaveBeenCalledTimes(1));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('goes back to the department’s number', async () => {
    const user = userEvent.setup();
    show({ quorum_type: 'count', quorum_threshold: 27 });

    await user.click(screen.getByRole('button', { name: 'Change the number needed' }));
    expect(screen.getByLabelText(/Members who must attend/)).toHaveValue('27');
    await user.click(screen.getByRole('radio', { name: /The department’s/ }));
    await user.click(screen.getByRole('button', { name: 'Save and count again' }));

    await waitFor(() => expect(clearMeetingQuorum).toHaveBeenCalledWith('m-1'));
    expect(setMeetingQuorum).not.toHaveBeenCalled();
  });

  it('keeps the dialog open when the save fails', async () => {
    clearMeetingQuorum.mockRejectedValue(new Error('Nope'));
    const user = userEvent.setup();
    show({});

    await user.click(screen.getByRole('button', { name: 'Change the number needed' }));
    await user.click(screen.getByRole('button', { name: 'Save and count again' }));

    await waitFor(() => expect(screen.getByRole('button', { name: 'Save and count again' })).toBeEnabled());
    expect(onChanged).not.toHaveBeenCalled();
  });
});
