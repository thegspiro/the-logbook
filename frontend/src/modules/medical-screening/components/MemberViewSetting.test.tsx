/**
 * What members see about their own screenings (owner, 2026-12-14): stored per
 * department; only a manager may change it.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithRouter } from '../../../test/utils';

const getSettings = vi.fn();
const updateSettings = vi.fn();

vi.mock('../services/api', () => ({
  medicalScreeningService: {
    getSettings: (...a: unknown[]) => getSettings(...a) as unknown,
    updateSettings: (...a: unknown[]) => updateSettings(...a) as unknown,
  },
}));
vi.mock('react-hot-toast', () => ({ default: { success: vi.fn(), error: vi.fn() } }));

import { MemberViewSetting } from './MemberViewSetting';

describe('MemberViewSetting', () => {
  beforeEach(() => {
    getSettings.mockReset();
    updateSettings.mockReset();
    getSettings.mockResolvedValue({ member_view: 'standing' });
    updateSettings.mockImplementation((payload: unknown) => Promise.resolve(payload));
  });

  it('shows the stored choice and saves a new one', async () => {
    const user = userEvent.setup();
    renderWithRouter(<MemberViewSetting canManage />);

    expect(await screen.findByLabelText(/Requirements and due dates/)).toBeChecked();
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
    await user.click(screen.getByLabelText(/Determination only/));
    await user.click(screen.getByRole('button', { name: 'Save' }));

    expect(updateSettings).toHaveBeenCalledWith({ member_view: 'determination' });
  });

  it('is read-only without the manage permission', async () => {
    renderWithRouter(<MemberViewSetting canManage={false} />);

    expect(await screen.findByLabelText(/Full record/)).toBeDisabled();
    expect(screen.queryByRole('button', { name: 'Save' })).not.toBeInTheDocument();
  });
});
