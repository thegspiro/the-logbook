import { beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import toast from 'react-hot-toast';
import { useAuthStore } from '../../stores/authStore';
import { createMockApiError, renderWithRouter } from '../../test/utils';
import type { PendingSkillSignoff } from '../../types/skillEvaluation';

const listPendingSignoffs = vi.fn();
const decideSignoff = vi.fn();

vi.mock('../../services/skillEvaluationService', () => ({
  skillEvaluationService: {
    listPendingSignoffs: (...args: unknown[]) => listPendingSignoffs(...args) as unknown,
    decideSignoff: (...args: unknown[]) => decideSignoff(...args) as unknown,
  },
}));
vi.mock('react-hot-toast', () => ({ default: { success: vi.fn(), error: vi.fn() } }));

import { PendingSkillSignoffs } from './PendingSkillSignoffs';

const waiting: PendingSkillSignoff = {
  id: 'c1',
  skill_id: 's1',
  skill_name: 'Pump Operations',
  member_id: 'm1',
  member_name: 'Mary Reyes',
  recorded_by_name: 'Olive Officer',
  recorded_at: '2026-03-01T12:00:00Z',
  notes: null,
  can_sign: true,
};

describe('PendingSkillSignoffs', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    listPendingSignoffs.mockReset();
    decideSignoff.mockReset();
    listPendingSignoffs.mockResolvedValue([waiting]);
    decideSignoff.mockResolvedValue(undefined);
  });

  it('shows nothing when nothing is waiting', async () => {
    listPendingSignoffs.mockResolvedValue([]);
    renderWithRouter(<PendingSkillSignoffs />);
    await waitFor(() => expect(listPendingSignoffs).toHaveBeenCalled());
    expect(screen.queryByRole('heading')).not.toBeInTheDocument();
  });

  it('neither asks for nor shows them at a shared station', () => {
    useAuthStore.setState({ user: { id: 'u1', station: { id: 's1', name: 'Hall', areas: ['training'] } } as never });
    try {
      renderWithRouter(<PendingSkillSignoffs />);
      expect(listPendingSignoffs).not.toHaveBeenCalled();
      expect(screen.queryByRole('heading')).not.toBeInTheDocument();
    } finally {
      useAuthStore.setState({ user: null });
    }
  });

  it('signs a skill off and takes it from the list', async () => {
    renderWithRouter(<PendingSkillSignoffs />);
    expect(await screen.findByText('Pump Operations: Mary Reyes')).toBeInTheDocument();
    listPendingSignoffs.mockResolvedValue([]);

    await userEvent.click(screen.getByRole('button', { name: 'Sign off' }));

    expect(decideSignoff).toHaveBeenCalledWith('c1', true);
    await waitFor(() => expect(screen.queryByText('Pump Operations: Mary Reyes')).not.toBeInTheDocument());
  });

  it('asks before recording a skill as not met', async () => {
    renderWithRouter(<PendingSkillSignoffs />);
    await userEvent.click(await screen.findByRole('button', { name: 'Not met' }));

    const dialog = await screen.findByRole('dialog');
    expect(decideSignoff).not.toHaveBeenCalled();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Record not met' }));

    await waitFor(() => expect(decideSignoff).toHaveBeenCalledWith('c1', false));
  });

  it('offers no buttons to someone who is not a named evaluator', async () => {
    listPendingSignoffs.mockResolvedValue([{ ...waiting, can_sign: false }]);
    renderWithRouter(<PendingSkillSignoffs />);
    expect(await screen.findByText('Only a named evaluator can sign this off')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Sign off' })).not.toBeInTheDocument();
  });

  it("shows the server's reason when a sign-off is refused", async () => {
    decideSignoff.mockRejectedValue(createMockApiError('This sign-off has already been decided', 400));
    renderWithRouter(<PendingSkillSignoffs />);
    await userEvent.click(await screen.findByRole('button', { name: 'Sign off' }));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('This sign-off has already been decided'));
  });

  it('says so when the list cannot be loaded', async () => {
    listPendingSignoffs.mockRejectedValue(createMockApiError('Training is unavailable', 500));
    renderWithRouter(<PendingSkillSignoffs />);
    expect(await screen.findByRole('alert')).toHaveTextContent('Training is unavailable');
  });
});
