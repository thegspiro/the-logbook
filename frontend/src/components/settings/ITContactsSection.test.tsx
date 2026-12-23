/** ONB2-31: no screen read or edited the IT contacts once setup was finished. */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

const get = vi.fn();
const update = vi.fn();
vi.mock('../../services/api', () => ({
  organizationService: {
    getITTeamSettings: (...args: unknown[]) => get(...args) as unknown,
    updateITTeamSettings: (...args: unknown[]) => update(...args) as unknown,
  },
}));
vi.mock('react-hot-toast', () => ({ default: { success: vi.fn(), error: vi.fn() } }));

import toast from 'react-hot-toast';
import ITContactsSection from './ITContactsSection';

const stored = {
  members: [
    { name: 'Dana Lee', email: 'dana@example.org', phone: '703-555-0100', role: 'IT Manager' },
    { name: 'Sam Ortiz', email: 'sam@example.org', phone: '703-555-0101', role: 'IT Support' },
  ],
  backup_access: { email: 'backup@example.org', phone: '703-555-0102', secondary_admin_email: null },
};

const save = () => screen.getByRole('button', { name: 'Save' });

beforeEach(() => {
  vi.clearAllMocks();
  get.mockReset();
  get.mockResolvedValue(stored);
  update.mockReset();
  update.mockImplementation((payload: unknown) => Promise.resolve(payload));
});

describe('ITContactsSection', () => {
  it('shows who is stored, with nothing to save yet', async () => {
    render(<ITContactsSection />);

    const primary = await screen.findByRole('group', { name: 'Primary contact' });
    expect(within(primary).getByLabelText(/^Name/)).toHaveValue('Dana Lee');
    expect(within(primary).getByLabelText(/^Email/)).toHaveValue('dana@example.org');
    expect(screen.getByLabelText('Recovery email')).toHaveValue('backup@example.org');
    expect(save()).toBeDisabled();
  });

  it('saves the list without a contact who has left, and clears a blanked recovery phone', async () => {
    const user = userEvent.setup();
    render(<ITContactsSection />);

    await user.click(await screen.findByRole('button', { name: 'Remove Dana Lee' }));
    await user.clear(screen.getByLabelText('Recovery phone'));
    await user.click(save());

    expect(update).toHaveBeenCalledWith({
      members: [stored.members[1]],
      backup_access: { email: 'backup@example.org', phone: null, secondary_admin_email: null },
    });
    expect(toast.success).toHaveBeenCalledWith('IT contacts saved');
    expect(save()).toBeDisabled();
  });

  it('flags a new contact with no usable email and does not save', async () => {
    const user = userEvent.setup();
    render(<ITContactsSection />);

    await user.click(await screen.findByRole('button', { name: 'Add contact' }));
    const added = screen.getByRole('group', { name: 'Contact 3' });
    await user.type(within(added).getByLabelText(/^Name/), 'Kim');
    await user.type(within(added).getByLabelText(/^Email/), 'kim@');
    await user.click(save());

    expect(within(added).getByLabelText(/^Email/)).toHaveAccessibleDescription('Enter a valid email address.');
    expect(within(added).getByLabelText(/^Email/)).toHaveFocus();
    expect(update).not.toHaveBeenCalled();
  });

  it('says nobody is told when the list is empty', async () => {
    get.mockResolvedValue({ members: [], backup_access: {} });
    render(<ITContactsSection />);

    expect(await screen.findByText(/nobody is told/)).toBeInTheDocument();
  });

  it('offers a retry instead of an empty form when loading fails', async () => {
    get.mockRejectedValueOnce(new Error('down'));
    const user = userEvent.setup();
    render(<ITContactsSection />);

    await screen.findByRole('alert');
    expect(screen.queryByRole('button', { name: 'Save' })).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Retry' }));

    expect(await screen.findByRole('group', { name: 'Primary contact' })).toBeInTheDocument();
  });

  it('keeps what was typed when the save fails', async () => {
    update.mockRejectedValueOnce(new Error('down'));
    const user = userEvent.setup();
    render(<ITContactsSection />);

    const email = await screen.findByLabelText('Recovery email');
    await user.clear(email);
    await user.type(email, 'new@example.org');
    await user.click(save());

    expect(toast.error).toHaveBeenCalled();
    expect(email).toHaveValue('new@example.org');
    expect(save()).toBeEnabled();
  });
});
