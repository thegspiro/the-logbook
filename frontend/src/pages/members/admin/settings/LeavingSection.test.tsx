/**
 * Leaving Members settings: who is copied when a member is dropped.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

const getMemberDropNotifications = vi.fn();
const updateMemberDropNotifications = vi.fn();
const getRoles = vi.fn();

vi.mock('../../../../services/userServices', () => ({
  organizationService: {
    getMemberDropNotifications: (...args: unknown[]) => getMemberDropNotifications(...args) as unknown,
    updateMemberDropNotifications: (...args: unknown[]) => updateMemberDropNotifications(...args) as unknown,
  },
}));
vi.mock('../../../../services/api', () => ({
  roleService: { getRoles: (...args: unknown[]) => getRoles(...args) as unknown },
}));

import LeavingSection from './LeavingSection';

// The page's autosave runs the saver straight away here.
const save = vi.fn((saver: () => Promise<unknown>) => void saver());

describe('LeavingSection', () => {
  beforeEach(() => {
    getMemberDropNotifications.mockReset();
    updateMemberDropNotifications.mockReset();
    getRoles.mockReset();
    save.mockClear();
    // `chief` is the second spelling the defaults carry; no position has it.
    getMemberDropNotifications.mockResolvedValue({
      cc_roles: ['quartermaster', 'chief'],
      cc_emails: ['records@example.com'],
      include_personal_email: true,
    });
    updateMemberDropNotifications.mockResolvedValue({});
    getRoles.mockResolvedValue([
      { id: 'r-1', name: 'Secretary', slug: 'secretary' },
      { id: 'r-2', name: 'Quartermaster', slug: 'quartermaster' },
    ]);
  });

  it('shows what the department has stored', async () => {
    render(<LeavingSection save={save} />);

    expect(await screen.findByRole('checkbox', { name: 'Quartermaster' })).toBeChecked();
    expect(screen.getByRole('checkbox', { name: 'Secretary' })).not.toBeChecked();
    expect(screen.getByText('records@example.com')).toBeInTheDocument();
    expect(screen.getByRole('switch', { name: /personal email/ })).toBeChecked();
  });

  it('adds a position without dropping the ones it does not list', async () => {
    const user = userEvent.setup();
    render(<LeavingSection save={save} />);
    await user.click(await screen.findByRole('checkbox', { name: 'Secretary' }));

    expect(updateMemberDropNotifications).toHaveBeenCalledWith({
      cc_roles: ['quartermaster', 'chief', 'secretary'],
      cc_emails: ['records@example.com'],
      include_personal_email: true,
    });
  });

  it('adds and removes an address', async () => {
    const user = userEvent.setup();
    render(<LeavingSection save={save} />);
    await user.type(await screen.findByRole('textbox', { name: 'Email address to copy' }), ' hr@example.com ');
    await user.click(screen.getByRole('button', { name: 'Add address' }));
    expect(updateMemberDropNotifications).toHaveBeenLastCalledWith(
      expect.objectContaining({ cc_emails: ['records@example.com', 'hr@example.com'] })
    );

    await user.click(screen.getByRole('button', { name: 'Remove records@example.com' }));
    expect(updateMemberDropNotifications).toHaveBeenLastCalledWith(
      expect.objectContaining({ cc_emails: ['hr@example.com'] })
    );
  });

  it.each([
    ['records', 'Enter one email address, such as records@example.com.'],
    ['Records@Example.com', 'That address is already on the list.'],
  ])('refuses %s beside the box and saves nothing', async (typed, message) => {
    const user = userEvent.setup();
    render(<LeavingSection save={save} />);
    await user.type(await screen.findByRole('textbox', { name: 'Email address to copy' }), typed);
    await user.click(screen.getByRole('button', { name: 'Add address' }));

    expect(screen.getByRole('alert')).toHaveTextContent(message);
    expect(save).not.toHaveBeenCalled();
  });

  it('turns the personal email off', async () => {
    const user = userEvent.setup();
    render(<LeavingSection save={save} />);
    await user.click(await screen.findByRole('switch', { name: /personal email/ }));
    expect(updateMemberDropNotifications).toHaveBeenCalledWith(
      expect.objectContaining({ include_personal_email: false })
    );
  });

  it('keeps the rest usable when the positions cannot be read', async () => {
    getRoles.mockRejectedValue(new Error('403'));
    const user = userEvent.setup();
    render(<LeavingSection save={save} />);

    expect(await screen.findByText(/positions could not be loaded/)).toBeInTheDocument();
    await user.click(screen.getByRole('switch', { name: /personal email/ }));
    expect(updateMemberDropNotifications).toHaveBeenCalledWith(
      expect.objectContaining({ cc_roles: ['quartermaster', 'chief'] })
    );
  });

  it('offers a retry when the settings do not load', async () => {
    getMemberDropNotifications.mockRejectedValueOnce(new Error('offline'));
    const user = userEvent.setup();
    render(<LeavingSection save={save} />);

    await user.click(await screen.findByRole('button', { name: 'Retry' }));
    expect(await screen.findByRole('checkbox', { name: 'Quartermaster' })).toBeChecked();
  });
});
