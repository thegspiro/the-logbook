/**
 * App review MSG2-27, MSG2-28, MSG2-32: the history list searched on every
 * keystroke and let an older answer land last, asked twice when a filter
 * changed on a later page, read a failed load as "No emails have been sent
 * yet", and left its icon buttons and status filter without names.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { MessageHistoryRecord } from '../types';

const { mockList, mockSendTestEmail } = vi.hoisted(() => ({
  mockList: vi.fn(),
  mockSendTestEmail: vi.fn(),
}));

vi.mock('../../../services/api', () => ({
  messageHistoryService: {
    list: (...args: unknown[]) => mockList(...args) as unknown,
    sendTestEmail: (...args: unknown[]) => mockSendTestEmail(...args) as unknown,
  },
}));

vi.mock('react-hot-toast', () => ({ default: { success: vi.fn(), error: vi.fn() } }));

import MessageHistoryList from './MessageHistoryList';

interface ListPage {
  items: MessageHistoryRecord[];
  total: number;
  skip: number;
  limit: number;
}

interface ListParams {
  skip: number;
  search?: string | undefined;
  status_filter?: string | undefined;
}

const record = (id: string, subject: string): MessageHistoryRecord => ({
  id,
  to_email: `${id}@example.com`,
  subject,
  status: 'sent',
  recipient_count: 1,
  sent_at: '2026-03-08T12:00:00Z',
});

const page = (items: MessageHistoryRecord[], total = items.length): ListPage => ({
  items,
  total,
  skip: 0,
  limit: 20,
});

const deferred = <T,>() => {
  let resolve: (value: T) => void = () => undefined;
  const promise = new Promise<T>((r) => {
    resolve = r;
  });
  return { promise, resolve };
};

describe('MessageHistoryList search (MSG2-27)', () => {
  beforeEach(() => {
    mockList.mockReset();
    mockSendTestEmail.mockReset();
  });

  it('shows the answer for the latest search even when an older one arrives last', async () => {
    const pending = new Map<string, ReturnType<typeof deferred<ListPage>>>();
    mockList.mockImplementation((params: ListParams) => {
      if (!params.search) return Promise.resolve(page([]));
      const d = deferred<ListPage>();
      pending.set(params.search, d);
      return d.promise;
    });
    const user = userEvent.setup();
    render(<MessageHistoryList templates={[]} />);
    await screen.findByText('No emails have been sent yet.');

    const box = screen.getByRole('textbox', { name: 'Search by subject or recipient' });
    await user.type(box, 'ab');
    await waitFor(() => expect(pending.has('ab')).toBe(true));
    await user.type(box, 'c');
    await waitFor(() => expect(pending.has('abc')).toBe(true));

    pending.get('abc')?.resolve(page([record('r-abc', 'Subject for abc')]));
    expect(await screen.findByText('Subject for abc')).toBeInTheDocument();
    await act(async () => {
      pending.get('ab')?.resolve(page([record('r-ab', 'Subject for ab')]));
      await Promise.resolve();
    });

    expect(screen.getByText('Subject for abc')).toBeInTheDocument();
    expect(screen.queryByText('Subject for ab')).not.toBeInTheDocument();
  });

  it('does not ask once per keystroke', async () => {
    mockList.mockResolvedValue(page([]));
    const user = userEvent.setup();
    render(<MessageHistoryList templates={[]} />);
    await screen.findByText('No emails have been sent yet.');

    await user.type(screen.getByRole('textbox', { name: 'Search by subject or recipient' }), 'hose');

    await waitFor(() => expect(mockList).toHaveBeenLastCalledWith(expect.objectContaining({ search: 'hose' })));
    const searches = mockList.mock.calls.map(([params]) => (params as ListParams).search);
    expect(searches).not.toContain('h');
    expect(searches).not.toContain('ho');
  });

  it('asks once, from the first page, when a filter changes on a later page', async () => {
    const many = Array.from({ length: 20 }, (_, i) => record(`r${i}`, `Message ${i}`));
    mockList.mockResolvedValue(page(many, 45));
    const user = userEvent.setup();
    render(<MessageHistoryList templates={[]} />);

    await user.click(await screen.findByRole('button', { name: 'Next page' }));
    await waitFor(() => expect(mockList).toHaveBeenLastCalledWith(expect.objectContaining({ skip: 20 })));
    await screen.findByText('2 / 3');
    mockList.mockClear();

    await user.selectOptions(screen.getByRole('combobox', { name: 'Filter by status' }), 'failed');

    await waitFor(() => expect(mockList).toHaveBeenCalled());
    // Let any follow-up render and its effects run before counting.
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(mockList).toHaveBeenCalledTimes(1);
    expect(mockList).toHaveBeenCalledWith(expect.objectContaining({ skip: 0, status_filter: 'failed' }));
  });
});

describe('MessageHistoryList failed load (MSG2-28)', () => {
  beforeEach(() => {
    mockList.mockReset();
    mockSendTestEmail.mockReset();
    mockList.mockRejectedValue(new Error('Network Error'));
  });

  it('says the load failed instead of claiming nothing was sent, and retries', async () => {
    const user = userEvent.setup();
    render(<MessageHistoryList templates={[]} />);

    const retry = await screen.findByRole('button', { name: 'Try again' });
    expect(screen.queryByText('No emails have been sent yet.')).not.toBeInTheDocument();

    mockList.mockResolvedValue(page([record('r1', 'Welcome aboard')]));
    await user.click(retry);

    expect(await screen.findByText('Welcome aboard')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Try again' })).not.toBeInTheDocument();
  });
});

describe('MessageHistoryList accessible names (MSG2-32)', () => {
  beforeEach(() => {
    mockList.mockReset();
    mockSendTestEmail.mockReset();
    mockList.mockResolvedValue(
      page(
        Array.from({ length: 20 }, (_, i) => record(`r${i}`, `Message ${i}`)),
        45
      )
    );
  });

  it('names the pagination buttons and the status filter', async () => {
    render(<MessageHistoryList templates={[]} />);

    expect(await screen.findByRole('button', { name: 'Next page' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Previous page' })).toBeInTheDocument();
    expect(screen.getByRole('combobox', { name: 'Filter by status' })).toBeInTheDocument();
  });

  it('ties the test email labels to their fields', async () => {
    const user = userEvent.setup();
    render(<MessageHistoryList templates={[]} />);

    await user.click(await screen.findByRole('button', { name: 'Send Test Email' }));

    expect(screen.getByLabelText('Recipient Email *')).toHaveAttribute('type', 'email');
    expect(screen.getByLabelText('Template (optional)').tagName).toBe('SELECT');
  });
  it('stays on the page the user moved to when the search box has not changed', async () => {
    const many = Array.from({ length: 20 }, (_, i) => record(`r${i}`, `Message ${i}`));
    mockList.mockResolvedValue(page(many, 45));
    const user = userEvent.setup();
    render(<MessageHistoryList templates={[]} />);

    // Move on before the search box's first debounce would have fired.
    await user.click(await screen.findByRole('button', { name: 'Next page' }));
    await screen.findByText('2 / 3');
    mockList.mockClear();

    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 400));
    });
    expect(screen.getByText('2 / 3')).toBeInTheDocument();
    expect(mockList).not.toHaveBeenCalled();
  });
});
