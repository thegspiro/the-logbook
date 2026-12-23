/**
 * While the member list loaded, and for good when it failed to, every saved
 * recipient of a message read "Former member". An author who believed it and
 * unticked them took the message away from current members.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

const mockGetRoles = vi.fn();
const mockGetUsers = vi.fn();

vi.mock('../../../services/api', () => ({
  messagesService: {
    createMessage: vi.fn(),
    updateMessage: vi.fn(),
    getAvailableRoles: () => mockGetRoles() as unknown,
  },
  userService: { getUsers: () => mockGetUsers() as unknown },
}));
vi.mock('react-hot-toast', () => ({ default: { success: vi.fn(), error: vi.fn() } }));
vi.mock('../../../hooks/useTimezone', () => ({ useTimezone: () => 'UTC' }));

import MessageComposeForm from './MessageComposeForm';

const toOneMember = {
  id: 'm1',
  organization_id: 'org1',
  title: 'Hydrant flushing',
  body: 'Tuesday.',
  priority: 'normal',
  target_type: 'members',
  target_member_ids: ['u1'],
  is_pinned: false,
  is_active: true,
  is_persistent: false,
  requires_acknowledgment: false,
  expires_at: null,
  scheduled_at: null,
};

const renderForm = () =>
  render(<MessageComposeForm message={toOneMember as never} onSaved={vi.fn()} onCancel={vi.fn()} />);

describe('MessageComposeForm audience lists', () => {
  beforeEach(() => {
    mockGetRoles.mockReset();
    mockGetRoles.mockResolvedValue([]);
    mockGetUsers.mockReset();
  });

  it('does not call a recipient a former member before the list has loaded', () => {
    mockGetUsers.mockReturnValue(new Promise(() => {}));
    renderForm();

    expect(screen.getByRole('checkbox', { name: 'Loading name…' })).toBeChecked();
    expect(screen.queryByText('Former member')).not.toBeInTheDocument();
  });

  it('says the lists could not be loaded and loads them again on request', async () => {
    mockGetUsers.mockRejectedValueOnce(new Error('offline'));
    renderForm();

    expect(await screen.findByText(/could not be loaded/i)).toBeInTheDocument();
    expect(screen.getByRole('checkbox', { name: 'Name not loaded' })).toBeChecked();
    expect(screen.queryByText('Former member')).not.toBeInTheDocument();

    mockGetUsers.mockResolvedValue([{ id: 'u1', first_name: 'Pat', last_name: 'Ortiz', status: 'active' }]);
    await userEvent.setup().click(screen.getByRole('button', { name: /retry|try again/i }));

    expect(await screen.findByRole('checkbox', { name: /Pat Ortiz/ })).toBeChecked();
    expect(screen.queryByText(/could not be loaded/i)).not.toBeInTheDocument();
  });

  it('still names a recipient who has left', async () => {
    mockGetUsers.mockResolvedValue([]);
    renderForm();

    expect(await screen.findByRole('checkbox', { name: 'Former member' })).toBeChecked();
  });
});
