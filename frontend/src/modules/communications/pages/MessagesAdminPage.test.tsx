/**
 * Workflow review W55: every row's actions were announced as "Edit message",
 * "Delete message" and "View acknowledgments", so a screen-reader user could
 * not tell which message a button acted on; and one recipient read "1 members".
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithRouter } from '../../../test/utils';
import type { DepartmentMessageRecord } from '../../../services/adminServices';

const mockGetMessages = vi.fn();
const mockGetRoles = vi.fn();
const mockDeleteMessage = vi.fn();
const mockGetReport = vi.fn();

vi.mock('../../../services/api', () => ({
  messagesService: {
    getMessages: (...args: unknown[]) => mockGetMessages(...args) as unknown,
    getAvailableRoles: (...args: unknown[]) => mockGetRoles(...args) as unknown,
    deleteMessage: (...args: unknown[]) => mockDeleteMessage(...args) as unknown,
    getAcknowledgmentReport: (...args: unknown[]) => mockGetReport(...args) as unknown,
  },
  userService: { getUsers: vi.fn().mockResolvedValue([]) },
}));

vi.mock('../../../hooks/useTimezone', () => ({ useTimezone: () => 'America/Chicago' }));

import { DEFAULT_PAGE_SIZE } from '../../../constants/config';
import MessagesAdminPage from './MessagesAdminPage';

const message = (overrides: Partial<DepartmentMessageRecord>): DepartmentMessageRecord =>
  ({
    id: 'm1',
    title: 'Hose test Saturday',
    body: 'Station 1, 0800.',
    priority: 'important',
    target_type: 'members',
    target_member_ids: ['u1'],
    is_pinned: false,
    is_persistent: false,
    requires_acknowledgment: true,
    is_active: true,
    created_at: '2026-10-05T21:42:00Z',
    ...overrides,
  }) as DepartmentMessageRecord;

describe('MessagesAdminPage rows (W55)', () => {
  beforeEach(() => {
    mockGetRoles.mockReset();
    mockGetRoles.mockResolvedValue([]);
    mockGetMessages.mockReset();
    mockGetMessages.mockResolvedValue({
      messages: [message({}), message({ id: 'm2', title: 'Officers meeting', target_type: 'all' })],
      total: 2,
    });
  });

  it("names each row's actions after its message", async () => {
    renderWithRouter(<MessagesAdminPage />);

    expect(await screen.findByRole('button', { name: 'Edit Hose test Saturday' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Delete Officers meeting' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'View acknowledgments for Hose test Saturday' })).toBeInTheDocument();
  });

  it('counts a single recipient as one member', async () => {
    renderWithRouter(<MessagesAdminPage />);

    expect(await screen.findByText(/^1 member ·/)).toBeInTheDocument();
  });
});

// App review B10 pass 7: two actions on this page that a second tap or a
// slow response could turn against the user.
describe('MessagesAdminPage delete and report', () => {
  const report = (id: string, read: number) => ({
    message_id: id,
    requires_acknowledgment: false,
    total_targeted: 9,
    total_read: read,
    total_acknowledged: 0,
    recipients: [],
  });

  beforeEach(() => {
    mockGetRoles.mockReset();
    mockGetRoles.mockResolvedValue([]);
    mockGetMessages.mockReset();
    mockGetMessages.mockResolvedValue({
      messages: [message({}), message({ id: 'm2', title: 'Officers meeting', target_type: 'all' })],
      total: 2,
    });
    mockDeleteMessage.mockReset();
    mockGetReport.mockReset();
  });

  // MSG2-18: a double tap on Delete sent two deletes.
  it('deletes once however fast Delete is pressed', async () => {
    let finishDelete: (value: unknown) => void = () => undefined;
    mockDeleteMessage.mockReturnValue(new Promise((resolve) => (finishDelete = resolve)));
    const user = userEvent.setup();
    renderWithRouter(<MessagesAdminPage />);

    await user.click(await screen.findByRole('button', { name: 'Delete Officers meeting' }));
    const confirm = screen.getByRole('button', { name: 'Delete' });
    await user.click(confirm);
    await user.click(confirm);

    expect(mockDeleteMessage).toHaveBeenCalledTimes(1);
    // Let the delete finish, so nothing is left in flight for later tests.
    finishDelete(undefined);
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Delete' })).not.toBeInTheDocument());
  });

  // MSG2-19: the first message's report, arriving after the second was opened,
  // replaced the second's under its row.
  it('shows the report of the message opened last, whatever answers first', async () => {
    let releaseFirst: (value: unknown) => void = () => undefined;
    mockGetReport.mockImplementation((id: string) =>
      id === 'm2'
        ? Promise.resolve(report('m2', 4))
        : new Promise((resolve) => {
            releaseFirst = resolve;
          })
    );
    const user = userEvent.setup();
    renderWithRouter(<MessagesAdminPage />);

    await user.click(await screen.findByRole('button', { name: 'View acknowledgments for Hose test Saturday' }));
    await user.click(screen.getByRole('button', { name: 'View acknowledgments for Officers meeting' }));
    expect(await screen.findByText('4/9')).toBeInTheDocument();
    await act(async () => {
      releaseFirst(report('m1', 7));
      await Promise.resolve();
    });

    expect(await screen.findByText('4/9')).toBeInTheDocument();
    expect(screen.queryByText('7/9')).not.toBeInTheDocument();
  });
});

describe('MessagesAdminPage keeps the list current', () => {
  beforeEach(() => {
    mockGetRoles.mockReset();
    mockGetRoles.mockResolvedValue([]);
    mockDeleteMessage.mockReset();
    mockDeleteMessage.mockResolvedValue(undefined);
    mockGetMessages.mockReset();
  });

  it('goes back a page when the last message on the last page is deleted', async () => {
    let total = DEFAULT_PAGE_SIZE + 1;
    mockGetMessages.mockImplementation((params: { skip: number; limit: number }) =>
      Promise.resolve({
        messages:
          params.skip === 0
            ? Array.from({ length: DEFAULT_PAGE_SIZE }, (_, i) => message({ id: `m${i}`, title: `Message ${i}` }))
            : total > DEFAULT_PAGE_SIZE
              ? [message({ id: 'last', title: 'Oldest message' })]
              : [],
        total,
      })
    );
    const user = userEvent.setup();
    renderWithRouter(<MessagesAdminPage />);
    await user.click(await screen.findByRole('button', { name: /next/i }));
    await user.click(await screen.findByRole('button', { name: 'Delete Oldest message' }));
    total = DEFAULT_PAGE_SIZE;
    await user.click(screen.getByRole('button', { name: /^Delete$/ }));

    expect(await screen.findByText('Message 0')).toBeInTheDocument();
    expect(screen.queryByText('No messages yet')).not.toBeInTheDocument();
  });

  it('reloads after an edit is closed, since part of it may have been saved', async () => {
    mockGetMessages.mockResolvedValue({ messages: [message({})], total: 1 });
    const user = userEvent.setup();
    renderWithRouter(<MessagesAdminPage />);
    await user.click(await screen.findByRole('button', { name: 'Edit Hose test Saturday' }));
    mockGetMessages.mockResolvedValue({ messages: [message({ title: 'Hose test Sunday' })], total: 1 });

    await user.click(screen.getByRole('button', { name: 'Cancel' }));

    expect(await screen.findByText('Hose test Sunday')).toBeInTheDocument();
  });
});
