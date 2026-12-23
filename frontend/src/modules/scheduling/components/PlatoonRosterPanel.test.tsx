import { beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithRouter } from '../../../test/utils';

const mockOverview = vi.fn();
const mockAssign = vi.fn();
vi.mock('../services/api', () => ({
  schedulingService: {
    getPlatoonOverview: (...a: unknown[]) => mockOverview(...a) as unknown,
    bulkAssignPlatoon: (...a: unknown[]) => mockAssign(...a) as unknown,
  },
}));

import { PlatoonRosterPanel } from './PlatoonRosterPanel';

const member = (id: string, name: string) => ({ user_id: id, user_name: name, rank: null });

beforeEach(() => {
  mockOverview.mockReset();
  mockOverview.mockResolvedValue({
    platoons_enabled: true,
    groups: [
      { platoon: 'A', member_count: 1, members: [member('u1', 'Avery Adams')] },
      { platoon: null, member_count: 2, members: [member('u2', 'Blake Brown'), member('u3', 'Casey Cole')] },
    ],
  });
  mockAssign.mockReset();
  mockAssign.mockResolvedValue({ updated: 1 });
});

describe('PlatoonRosterPanel', () => {
  // The member endpoints refused an officer who runs scheduling but does not
  // manage members, on a screen that officer is given.
  it('saves through scheduling, one request per platoon', async () => {
    const user = userEvent.setup();
    renderWithRouter(<PlatoonRosterPanel />);

    await user.selectOptions(await screen.findByLabelText(/Blake Brown/), 'B');
    await user.selectOptions(screen.getByLabelText(/Casey Cole/), 'B');
    await user.selectOptions(screen.getByLabelText(/Avery Adams/), '');
    await user.click(screen.getByRole('button', { name: /save/i }));

    await waitFor(() => expect(mockAssign).toHaveBeenCalledTimes(2));
    expect(mockAssign).toHaveBeenCalledWith(['u2', 'u3'], 'B');
    expect(mockAssign).toHaveBeenCalledWith(['u1'], null);
  });

  it('says the roster did not load, rather than that nobody is on it', async () => {
    const user = userEvent.setup();
    mockOverview.mockRejectedValueOnce(new Error('offline'));
    renderWithRouter(<PlatoonRosterPanel />);

    expect(await screen.findByRole('alert')).toHaveTextContent('could not be loaded');
    expect(screen.queryByText(/No members found/)).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByLabelText(/Avery Adams/)).toBeInTheDocument();
  });
});
