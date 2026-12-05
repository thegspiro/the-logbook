/**
 * App review MSG2-28 and MSG2-32: a failed inbox load showed its error beside
 * "No messages", with no way to try again; and an unread row was marked only
 * by a coloured bar and a heavier title, which a screen reader does not say.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { BrowserRouter } from 'react-router';
import type { InboxMessage } from '../../../services/adminServices';

const { mockGetInbox } = vi.hoisted(() => ({ mockGetInbox: vi.fn() }));

vi.mock('../../../services/api', () => ({
  messagesService: {
    getInbox: (...args: unknown[]) => mockGetInbox(...args) as unknown,
  },
}));

import MessagesInboxPage from './MessagesInboxPage';

const msg = (overrides: Partial<InboxMessage> = {}): InboxMessage => ({
  id: 'm1',
  title: 'Mandatory training',
  body: 'Please complete by Friday.',
  priority: 'normal',
  target_type: 'all',
  is_pinned: false,
  is_persistent: false,
  requires_acknowledgment: false,
  is_read: false,
  is_acknowledged: false,
  ...overrides,
});

const renderPage = () =>
  render(
    <BrowserRouter>
      <MessagesInboxPage />
    </BrowserRouter>
  );

describe('MessagesInboxPage failed load (MSG2-28)', () => {
  beforeEach(() => {
    mockGetInbox.mockReset();
    mockGetInbox.mockRejectedValue(new Error('Network Error'));
  });

  it('offers a retry instead of saying there are no messages', async () => {
    const user = userEvent.setup();
    renderPage();

    const retry = await screen.findByRole('button', { name: 'Try again' });
    expect(screen.queryByText('No messages')).not.toBeInTheDocument();

    mockGetInbox.mockResolvedValue([msg()]);
    await user.click(retry);

    expect(await screen.findByRole('link', { name: /Mandatory training/ })).toBeInTheDocument();
  });
});

describe('MessagesInboxPage unread rows (MSG2-32)', () => {
  beforeEach(() => {
    mockGetInbox.mockReset();
    mockGetInbox.mockResolvedValue([
      msg(),
      msg({ id: 'm2', title: 'Hose testing results', is_read: true }),
    ]);
  });

  it('says "Unread" on an unread row and not on a read one', async () => {
    renderPage();

    const unread = await screen.findByRole('link', { name: /Mandatory training/ });
    expect(within(unread).getByText('Unread')).toBeInTheDocument();
    const read = screen.getByRole('link', { name: /Hose testing results/ });
    expect(within(read).queryByText('Unread')).not.toBeInTheDocument();
  });
});
