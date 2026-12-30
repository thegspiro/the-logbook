/** Owner decision MM6-20: an officer can set the quorum result by hand. */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithRouter } from '../../../test/utils';

const { overrideQuorum, clearQuorumOverride } = vi.hoisted(() => ({
  overrideQuorum: vi.fn(),
  clearQuorumOverride: vi.fn(),
}));

vi.mock('../services/api', () => ({ minutesService: { overrideQuorum, clearQuorumOverride } }));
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
});
