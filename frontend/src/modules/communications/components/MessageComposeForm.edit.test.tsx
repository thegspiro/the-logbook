/**
 * MSG2-7: every edit re-sent the stored expiry, and the server validates the
 * expiry whenever the key is present — so a published message past its
 * expiry could not be edited at all, not even to fix a typo ("The expiry time
 * must be in the future"). An edit now sends the expiry and schedule only when
 * they were changed; clearing one still sends null.
 *
 * MSG2-8: the edit form offered "Schedule for later" on a message already
 * published, which the server refuses.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

const mockUpdate = vi.fn();

vi.mock('../../../services/api', () => ({
  messagesService: {
    createMessage: vi.fn(),
    updateMessage: (...args: unknown[]) => mockUpdate(...args) as unknown,
    getAvailableRoles: () => Promise.resolve([]),
  },
  userService: { getUsers: () => Promise.resolve([]) },
}));
vi.mock('react-hot-toast', () => ({ default: { success: vi.fn(), error: vi.fn() } }));
vi.mock('../../../hooks/useTimezone', () => ({ useTimezone: () => 'UTC' }));

import MessageComposeForm from './MessageComposeForm';

const published = {
  id: 'm1',
  organization_id: 'org1',
  title: 'Hydrant flushing Tuesday',
  body: 'Expect low pressure on Main St.',
  priority: 'normal' as const,
  target_type: 'all' as const,
  is_pinned: false,
  is_active: true,
  is_persistent: false,
  requires_acknowledgment: false,
  expires_at: '2026-11-01T12:00:00Z',
  scheduled_at: null,
};

describe('MessageComposeForm editing a published message', () => {
  beforeEach(() => {
    mockUpdate.mockReset();
    mockUpdate.mockResolvedValue({ id: 'm1' });
  });

  it('saves a typo fix on an expired message without re-sending its expiry', async () => {
    const user = userEvent.setup();
    render(<MessageComposeForm message={published as never} onSaved={vi.fn()} onCancel={vi.fn()} />);

    await user.type(screen.getByLabelText(/^Title/), '!');
    await user.click(screen.getByRole('button', { name: /save changes/i }));

    await waitFor(() => expect(mockUpdate).toHaveBeenCalledTimes(1));
    const [, payload] = mockUpdate.mock.calls[0] as [string, Record<string, unknown>];
    expect(payload.title).toBe('Hydrant flushing Tuesday!');
    expect(payload).not.toHaveProperty('expires_at');
    expect(payload).not.toHaveProperty('scheduled_at');
  });

  it('offers only the statuses a message reaches, and drops a stored one it does not', async () => {
    const user = userEvent.setup();
    const message = { ...published, target_type: 'statuses', target_statuses: ['active', 'inactive', 'retired'] };
    render(<MessageComposeForm message={message as never} onSaved={vi.fn()} onCancel={vi.fn()} />);

    expect(screen.getByRole('checkbox', { name: 'Active' })).toBeChecked();
    expect(screen.getByRole('checkbox', { name: 'Probationary' })).toBeInTheDocument();
    expect(screen.getByRole('checkbox', { name: /^Retired/ })).toBeChecked();
    for (const name of ['Leave', 'Inactive']) {
      expect(screen.queryByRole('checkbox', { name })).not.toBeInTheDocument();
    }
    await user.click(screen.getByRole('button', { name: /save changes/i }));

    await waitFor(() => expect(mockUpdate).toHaveBeenCalledTimes(1));
    const [, payload] = mockUpdate.mock.calls[0] as [string, Record<string, unknown>];
    expect(payload.target_statuses).toEqual(['active', 'retired']);
  });

  it('still clears an expiry the officer removed', async () => {
    const user = userEvent.setup();
    render(<MessageComposeForm message={published as never} onSaved={vi.fn()} onCancel={vi.fn()} />);

    await user.clear(screen.getByLabelText(/^Expires/));
    await user.click(screen.getByRole('button', { name: /save changes/i }));

    await waitFor(() => expect(mockUpdate).toHaveBeenCalledTimes(1));
    const [, payload] = mockUpdate.mock.calls[0] as [string, Record<string, unknown>];
    expect(payload.expires_at).toBeNull();
  });

  it('does not offer to schedule a message already published', async () => {
    render(<MessageComposeForm message={published as never} onSaved={vi.fn()} onCancel={vi.fn()} />);

    expect(screen.queryByLabelText(/^Schedule for later/)).not.toBeInTheDocument();
  });
});

describe('MessageComposeForm asking for acknowledgment again (MSG2-16)', () => {
  const ASK_AGAIN = 'Ask everyone to acknowledge again';
  const acknowledged = { ...published, requires_acknowledgment: true };

  beforeEach(() => {
    mockUpdate.mockReset();
    mockUpdate.mockResolvedValue({ id: 'm1' });
  });

  const save = async (user: ReturnType<typeof userEvent.setup>) => {
    await user.click(screen.getByRole('button', { name: /save changes/i }));
    await waitFor(() => expect(mockUpdate).toHaveBeenCalledTimes(1));
    return (mockUpdate.mock.calls[0] as [string, Record<string, unknown>])[1];
  };

  it('asks only when the editor ticks the box', async () => {
    const user = userEvent.setup();
    render(<MessageComposeForm message={acknowledged as never} onSaved={vi.fn()} onCancel={vi.fn()} />);

    expect(screen.getByRole('checkbox', { name: ASK_AGAIN })).not.toBeChecked();

    expect(await save(user)).not.toHaveProperty('ask_again');
  });

  it('sends the request when it is ticked', async () => {
    const user = userEvent.setup();
    render(<MessageComposeForm message={acknowledged as never} onSaved={vi.fn()} onCancel={vi.fn()} />);

    await user.click(screen.getByRole('checkbox', { name: ASK_AGAIN }));

    expect(await save(user)).toMatchObject({ ask_again: true, requires_acknowledgment: true });
  });

  it('drops the request when acknowledgment is turned off after ticking it', async () => {
    const user = userEvent.setup();
    render(<MessageComposeForm message={acknowledged as never} onSaved={vi.fn()} onCancel={vi.fn()} />);

    await user.click(screen.getByRole('checkbox', { name: ASK_AGAIN }));
    await user.click(screen.getByRole('checkbox', { name: 'Require acknowledgment' }));

    expect(screen.queryByRole('checkbox', { name: ASK_AGAIN })).not.toBeInTheDocument();
    expect(await save(user)).not.toHaveProperty('ask_again');
  });

  it('says members are told when acknowledgment becomes required', async () => {
    const user = userEvent.setup();
    render(<MessageComposeForm message={published as never} onSaved={vi.fn()} onCancel={vi.fn()} />);

    await user.click(screen.getByRole('checkbox', { name: 'Require acknowledgment' }));

    expect(screen.getByText(/are emailed that it now needs their acknowledgment/)).toBeInTheDocument();
    expect(screen.queryByRole('checkbox', { name: ASK_AGAIN })).not.toBeInTheDocument();
  });

  it('does not offer it on a message still waiting to be sent', () => {
    const scheduled = { ...acknowledged, scheduled_at: '2027-11-01T12:00:00Z' };
    render(<MessageComposeForm message={scheduled as never} onSaved={vi.fn()} onCancel={vi.fn()} />);

    expect(screen.queryByRole('checkbox', { name: ASK_AGAIN })).not.toBeInTheDocument();
  });
});
