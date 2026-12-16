/**
 * Contact Visibility: each change saves the whole section.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

const getSettings = vi.fn();
const updateContactInfoSettings = vi.fn();

vi.mock('../../../../services/userServices', () => ({
  organizationService: {
    getSettings: (...args: unknown[]) => getSettings(...args) as unknown,
    updateContactInfoSettings: (...args: unknown[]) => updateContactInfoSettings(...args) as unknown,
  },
}));

import ContactVisibilitySection from './ContactVisibilitySection';

describe('ContactVisibilitySection', () => {
  beforeEach(() => {
    getSettings.mockReset();
    updateContactInfoSettings.mockReset();
    getSettings.mockResolvedValue({
      contact_info_visibility: { enabled: true, show_email: false, show_phone: false, show_mobile: false },
    });
    updateContactInfoSettings.mockResolvedValue({});
  });

  it('a retried save sends the section as it is now, not as it was', async () => {
    // The page's retry re-runs every saver that has not succeeded, so a
    // saver holding the values from its own click would undo a later one.
    const savers: (() => Promise<unknown>)[] = [];
    const queue = vi.fn((saver: () => Promise<unknown>) => {
      savers.push(saver);
    });
    const user = userEvent.setup();
    render(<ContactVisibilitySection save={queue} />);

    await user.click(await screen.findByRole('switch', { name: 'Show Email Addresses' }));
    await user.click(screen.getByRole('switch', { name: 'Show Phone Numbers' }));
    await savers[0]?.();

    expect(updateContactInfoSettings).toHaveBeenCalledWith({
      enabled: true,
      show_email: true,
      show_phone: true,
      show_mobile: false,
    });
  });
});
