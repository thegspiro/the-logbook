/**
 * App review MSG2-28: a failed load showed its error beside "No messages
 * yet", an older filter's answer could land after the current one, and a
 * filter change on a later page asked twice — once for the filter on the old
 * page and again once the page reset.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithRouter } from '../../../test/utils';
import type { DepartmentMessageRecord } from '../../../services/adminServices';

const { mockGetMessages, mockGetRoles } = vi.hoisted(() => ({
  mockGetMessages: vi.fn(),
  mockGetRoles: vi.fn(),
}));

vi.mock('../../../services/api', () => ({
  messagesService: {
    getMessages: (...args: unknown[]) => mockGetMessages(...args) as unknown,
    getAvailableRoles: (...args: unknown[]) => mockGetRoles(...args) as unknown,
    deleteMessage: vi.fn(),
    getAcknowledgmentReport: vi.fn(),
  },
  userService: { getUsers: vi.fn() },
}));

vi.mock('../../../hooks/useTimezone', () => ({ useTimezone: () => 'America/Chicago' }));

import MessagesAdminPage from './MessagesAdminPage';

interface MessagesPage {
  messages: DepartmentMessageRecord[];
  total: number;
}

interface GetMessagesParams {
  skip: number;
  search?: string;
  priority?: string;
}

const message = (id: string, title: string): DepartmentMessageRecord =>
  ({
    id,
    title,
    body: 'Body.',
    priority: 'normal',
    target_type: 'all',
    is_pinned: false,
    is_persistent: false,
    requires_acknowledgment: false,
    is_active: true,
    created_at: '2026-10-05T21:42:00Z',
  }) as DepartmentMessageRecord;

const deferred = <T,>() => {
  let resolve: (value: T) => void = () => undefined;
  const promise = new Promise<T>((r) => {
    resolve = r;
  });
  return { promise, resolve };
};

describe('MessagesAdminPage failed load (MSG2-28)', () => {
  beforeEach(() => {
    mockGetRoles.mockReset();
    mockGetRoles.mockResolvedValue([]);
    mockGetMessages.mockReset();
    mockGetMessages.mockRejectedValue(new Error('Network Error'));
  });

  it('offers a retry instead of the empty state', async () => {
    const user = userEvent.setup();
    renderWithRouter(<MessagesAdminPage />);

    const retry = await screen.findByRole('button', { name: 'Try again' });
    expect(screen.queryByText('No messages yet')).not.toBeInTheDocument();

    mockGetMessages.mockResolvedValue({ messages: [message('m1', 'Hose test Saturday')], total: 1 });
    await user.click(retry);

    expect(await screen.findByText('Hose test Saturday')).toBeInTheDocument();
  });
});

describe('MessagesAdminPage overlapping loads (MSG2-28)', () => {
  beforeEach(() => {
    mockGetRoles.mockReset();
    mockGetRoles.mockResolvedValue([]);
    mockGetMessages.mockReset();
  });

  it('keeps the answer for the current filter when an older one arrives last', async () => {
    const pending = new Map<string, ReturnType<typeof deferred<MessagesPage>>>();
    mockGetMessages.mockImplementation((params: GetMessagesParams) => {
      const key = params.priority ?? 'all';
      if (key === 'all') return Promise.resolve({ messages: [message('m0', 'Everything')], total: 1 });
      const d = deferred<MessagesPage>();
      pending.set(key, d);
      return d.promise;
    });
    const user = userEvent.setup();
    renderWithRouter(<MessagesAdminPage />);
    const filter = await screen.findByRole('combobox', { name: 'Filter by priority' });

    await user.selectOptions(filter, 'important');
    await user.selectOptions(filter, 'urgent');
    await waitFor(() => expect(pending.has('urgent')).toBe(true));

    pending.get('urgent')?.resolve({ messages: [message('m2', 'Urgent one')], total: 1 });
    expect(await screen.findByText('Urgent one')).toBeInTheDocument();
    await act(async () => {
      pending.get('important')?.resolve({ messages: [message('m1', 'Important one')], total: 1 });
      await Promise.resolve();
    });

    expect(screen.getByText('Urgent one')).toBeInTheDocument();
    expect(screen.queryByText('Important one')).not.toBeInTheDocument();
  });

  // The search box's debounce ran on mount too, and its timer reset the page:
  // paging forward within 300 ms of the page loading bounced back to page 1,
  // with a second load. That stray reset is also what made the test below
  // count two calls when a loaded runner straddled the timer.
  it('stays on the page chosen before the search debounce has run', async () => {
    const many = Array.from({ length: 25 }, (_, i) => message(`m${i}`, `Message ${i}`));
    mockGetMessages.mockResolvedValue({ messages: many, total: 60 });
    const user = userEvent.setup();
    renderWithRouter(<MessagesAdminPage />);

    await user.click(await screen.findByRole('button', { name: 'Next page' }));
    await waitFor(() => expect(mockGetMessages).toHaveBeenLastCalledWith(expect.objectContaining({ skip: 25 })));
    mockGetMessages.mockClear();
    // Past the 300 ms debounce, measured from the page's first render.
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 400));
    });

    expect(mockGetMessages).not.toHaveBeenCalled();
  });

  it('asks once, from the first page, when a filter changes on a later page', async () => {
    const many = Array.from({ length: 25 }, (_, i) => message(`m${i}`, `Message ${i}`));
    mockGetMessages.mockResolvedValue({ messages: many, total: 60 });
    const user = userEvent.setup();
    renderWithRouter(<MessagesAdminPage />);

    await user.click(await screen.findByRole('button', { name: 'Next page' }));
    await waitFor(() => expect(mockGetMessages).toHaveBeenLastCalledWith(expect.objectContaining({ skip: 25 })));
    mockGetMessages.mockClear();

    await user.selectOptions(screen.getByRole('combobox', { name: 'Filter by priority' }), 'urgent');

    await waitFor(() => expect(mockGetMessages).toHaveBeenCalled());
    // Let any follow-up render and its effects run before counting.
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(mockGetMessages).toHaveBeenCalledTimes(1);
    expect(mockGetMessages).toHaveBeenCalledWith(expect.objectContaining({ skip: 0, priority: 'urgent' }));
  });
});
