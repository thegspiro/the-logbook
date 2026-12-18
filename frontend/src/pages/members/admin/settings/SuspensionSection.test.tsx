/**
 * The Suspension settings: three switches, each off by default.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

const getSettings = vi.fn();
const updateSuspensionSettings = vi.fn();

vi.mock('../../../../services/userServices', () => ({
  organizationService: {
    getSettings: (...args: unknown[]) => getSettings(...args) as unknown,
    updateSuspensionSettings: (...args: unknown[]) => updateSuspensionSettings(...args) as unknown,
  },
}));

import SuspensionSection from './SuspensionSection';

// The page's autosave runs the saver straight away here.
const save = vi.fn((saver: () => Promise<unknown>) => void saver());

describe('SuspensionSection', () => {
  beforeEach(() => {
    getSettings.mockReset();
    updateSuspensionSettings.mockReset();
    save.mockClear();
    getSettings.mockResolvedValue({
      contact_info_visibility: { enabled: false, show_email: false, show_phone: false, show_mobile: false },
      suspension: { may_sign_in: false, may_attend_events: true, may_work_shifts: false },
    });
    updateSuspensionSettings.mockResolvedValue({});
  });

  it('shows what the department has stored', async () => {
    render(<SuspensionSection save={save} />);

    expect(
      await screen.findByRole('switch', { name: 'Suspended members may attend training and events' })
    ).toBeChecked();
    expect(screen.getByRole('switch', { name: 'Suspended members may sign in' })).not.toBeChecked();
    expect(screen.getByRole('switch', { name: 'Suspended members may be scheduled for shifts' })).not.toBeChecked();
  });

  it('turning one switch on saves all three', async () => {
    const user = userEvent.setup();
    render(<SuspensionSection save={save} />);

    const signIn = await screen.findByRole('switch', { name: 'Suspended members may sign in' });
    await user.click(signIn);

    expect(updateSuspensionSettings).toHaveBeenCalledWith({
      may_sign_in: true,
      may_attend_events: true,
      may_work_shifts: false,
    });
    expect(signIn).toBeChecked();
  });

  it('reads a department that never saved the section as every switch off', async () => {
    getSettings.mockResolvedValue({
      contact_info_visibility: { enabled: false, show_email: false, show_phone: false, show_mobile: false },
    });
    render(<SuspensionSection save={save} />);

    const signIn = await screen.findByRole('switch', { name: 'Suspended members may sign in' });
    expect(signIn).not.toBeChecked();
    expect(screen.getByRole('switch', { name: 'Suspended members may attend training and events' })).not.toBeChecked();
  });

  it('says so when the settings do not load', async () => {
    getSettings.mockRejectedValue(new Error('offline'));
    render(<SuspensionSection save={save} />);

    expect(await screen.findByRole('alert')).toHaveTextContent('These settings did not load');
  });

  it('a retried save sends the switches as they are now, not as they were', async () => {
    // The page's retry re-runs every saver that has not succeeded, so a
    // saver holding the values from its own click would undo a later one.
    const savers: (() => Promise<unknown>)[] = [];
    const queue = vi.fn((saver: () => Promise<unknown>) => {
      savers.push(saver);
    });
    const user = userEvent.setup();
    render(<SuspensionSection save={queue} />);

    await user.click(await screen.findByRole('switch', { name: 'Suspended members may sign in' }));
    await user.click(screen.getByRole('switch', { name: 'Suspended members may be scheduled for shifts' }));
    await savers[0]?.();

    expect(updateSuspensionSettings).toHaveBeenCalledWith({
      may_sign_in: true,
      may_attend_events: true,
      may_work_shifts: true,
    });
  });
});
