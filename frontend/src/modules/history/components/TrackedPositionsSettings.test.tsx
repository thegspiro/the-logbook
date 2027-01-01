import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

const mockList = vi.fn();
const mockTrack = vi.fn();

vi.mock('../services/api', () => ({
  historyService: {
    listTrackedPositions: (...args: unknown[]) => mockList(...args) as unknown,
    trackPosition: (...args: unknown[]) => mockTrack(...args) as unknown,
  },
}));
vi.mock('react-hot-toast', () => ({ default: { success: vi.fn(), error: vi.fn() } }));

import { TrackedPositionsSettings } from './TrackedPositionsSettings';

describe('TrackedPositionsSettings', () => {
  beforeEach(() => {
    mockList.mockReset();
    mockList.mockResolvedValue([
      { id: 'rank-fire_chief', name: 'Fire Chief', kind: 'rank', is_tracked: true },
      { id: 'position-1', name: 'Bylaws Committee', kind: 'committee', is_tracked: false },
    ]);
    mockTrack.mockReset();
    mockTrack.mockResolvedValue(undefined);
  });

  it('switches a committee on', async () => {
    render(<TrackedPositionsSettings />);
    const committee = await screen.findByRole('switch', { name: 'Track Bylaws Committee' });
    expect(screen.getByRole('switch', { name: 'Track Fire Chief' })).toBeChecked();
    expect(committee).not.toBeChecked();
    // No office exists, so there is no empty heading for them.
    expect(screen.queryByRole('heading', { name: 'Offices' })).not.toBeInTheDocument();
    await userEvent.click(committee);
    expect(mockTrack).toHaveBeenCalledWith('position-1', true);
    await waitFor(() => expect(committee).toBeChecked());
  });

  it('leaves the switch as it was when the change did not save', async () => {
    mockTrack.mockRejectedValue(new Error('The server is down'));
    render(<TrackedPositionsSettings />);
    const chief = await screen.findByRole('switch', { name: 'Track Fire Chief' });
    await userEvent.click(chief);
    await waitFor(() => expect(chief).toBeEnabled());
    expect(chief).toBeChecked();
  });
});
