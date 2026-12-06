/**
 * App review B15 pass 8 — Pending Review.
 *
 * - The edit form's category select listed retired categories as if live; the
 *   server refuses a move into one.
 * - Its Category and Description labels named nothing.
 * - The bulk selection kept entries already approved or rejected one by one,
 *   so "Approve 2 Selected" counted an entry no longer on the screen.
 * - Approve, Reject and bulk approve took a second tap while the first was in
 *   flight: a success toast, then an error for the same entry.
 * - Approving the last entry on a later page left the officer on an empty page
 *   reading "No entries pending review" while other pages still held some.
 */

import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderWithRouter } from '../../../test/utils';
import type { AdminHoursCategory, AdminHoursEntry } from '../types';
import PendingReviewTab from './PendingReviewTab';

const { store } = vi.hoisted(() => {
  const state: { current: Record<string, unknown> } = { current: {} };
  return { store: state };
});

vi.mock('../store/adminHoursStore', () => ({
  useAdminHoursStore: (selector: (state: unknown) => unknown) => selector(store.current),
}));
vi.mock('../services/api', () => ({
  adminHoursEntryService: { exportCsv: vi.fn() },
}));
vi.mock('../../../hooks/useTimezone', () => ({ useTimezone: () => 'America/Chicago' }));

const category = (overrides: Partial<AdminHoursCategory> = {}): AdminHoursCategory => ({
  id: 'cat-1',
  organizationId: 'org-1',
  name: 'Station Maintenance',
  description: null,
  color: '#10B981',
  requireApproval: true,
  autoApproveUnderHours: null,
  maxHoursPerSession: 12,
  isActive: true,
  sortOrder: 0,
  createdAt: '2026-10-01T00:00:00Z',
  updatedAt: '2026-10-01T00:00:00Z',
  ...overrides,
});

const entry = (overrides: Partial<AdminHoursEntry> = {}): AdminHoursEntry => ({
  id: 'e-1',
  organizationId: 'org-1',
  userId: 'u-1',
  categoryId: 'cat-1',
  clockInAt: '2026-10-14T23:30:00Z',
  clockOutAt: '2026-10-15T01:30:00Z',
  durationMinutes: 120,
  description: null,
  entryMethod: 'manual',
  status: 'pending',
  approvedBy: null,
  approvedAt: null,
  rejectionReason: null,
  sourceEventId: null,
  sourceRsvpId: null,
  createdAt: '2026-10-15T00:00:00Z',
  updatedAt: '2026-10-15T00:00:00Z',
  categoryName: 'Station Maintenance',
  categoryColor: null,
  userName: 'Jordan Avery',
  approverName: null,
  sourceEventName: null,
  ...overrides,
});

const fetchAllEntries = vi.fn();
const editEntry = vi.fn();
const reviewEntry = vi.fn();
const bulkApprove = vi.fn();

const jordan = "Jordan Avery's Station Maintenance on 10/14/2026";
const sam = "Sam Rivera's Station Maintenance on 10/14/2026";

beforeEach(() => {
  for (const fn of [fetchAllEntries, editEntry, reviewEntry, bulkApprove]) fn.mockReset();
  fetchAllEntries.mockResolvedValue(undefined);
  editEntry.mockResolvedValue(undefined);
  reviewEntry.mockResolvedValue(undefined);
  bulkApprove.mockResolvedValue(1);
  store.current = {
    categories: [
      category(),
      category({ id: 'cat-2', name: 'Fundraising' }),
      category({ id: 'cat-3', name: 'Old Duty', isActive: false }),
    ],
    allEntries: [entry(), entry({ id: 'e-2', userName: 'Sam Rivera' })],
    allEntriesTotal: 2,
    entriesLoading: false,
    allEntriesLoadFailed: false,
    fetchAllEntries,
    editEntry,
    reviewEntry,
    bulkApprove,
  };
});

/** A promise the test settles by hand, to hold a request in flight. */
const held = () => {
  let release: () => void = () => undefined;
  const promise = new Promise<void>((resolve) => {
    release = resolve;
  });
  return { promise, release };
};

describe('the edit form', () => {
  it('offers only live categories, and marks a retired one the entry already sits in', () => {
    store.current = {
      ...store.current,
      categories: [
        category({ isActive: false }),
        category({ id: 'cat-2', name: 'Fundraising' }),
        category({ id: 'cat-3', name: 'Old Duty', isActive: false }),
      ],
    };
    renderWithRouter(<PendingReviewTab />);
    fireEvent.click(screen.getByRole('button', { name: `Edit ${jordan}` }));

    const select = screen.getByRole('combobox', { name: 'Category' });
    const options = within(select)
      .getAllByRole('option')
      .map((o) => o.textContent);
    expect(options).toEqual(['Station Maintenance (retired)', 'Fundraising']);
  });

  it('ties the Category and Description labels to their controls', () => {
    renderWithRouter(<PendingReviewTab />);
    fireEvent.click(screen.getByRole('button', { name: `Edit ${jordan}` }));

    expect(screen.getByLabelText('Category').tagName).toBe('SELECT');
    expect(screen.getByLabelText('Description').tagName).toBe('INPUT');
  });
});

describe('the bulk selection', () => {
  it('drops an entry that has left the list since it was ticked', async () => {
    const view = renderWithRouter(<PendingReviewTab />);
    fireEvent.click(screen.getByRole('checkbox', { name: `Select ${jordan}` }));
    fireEvent.click(screen.getByRole('checkbox', { name: `Select ${sam}` }));
    expect(screen.getByRole('button', { name: /Approve 2 Selected/ })).toBeInTheDocument();

    // Jordan's entry was approved on its own; the reload no longer lists it.
    store.current = {
      ...store.current,
      allEntries: [entry({ id: 'e-2', userName: 'Sam Rivera' })],
      allEntriesTotal: 1,
    };
    view.rerender(<PendingReviewTab />);

    fireEvent.click(screen.getByRole('button', { name: /Approve 1 Selected/ }));
    await waitFor(() => expect(bulkApprove).toHaveBeenCalledWith(['e-2']));
  });
});

describe('a second tap while a review is in flight', () => {
  it('approves an entry once', async () => {
    const request = held();
    reviewEntry.mockReturnValueOnce(request.promise);
    renderWithRouter(<PendingReviewTab />);

    const approve = screen.getByRole('button', { name: `Approve ${jordan}` });
    fireEvent.click(approve);
    fireEvent.click(approve);
    await act(async () => {
      request.release();
      await request.promise;
    });

    expect(reviewEntry).toHaveBeenCalledTimes(1);
  });

  it('rejects an entry once', async () => {
    const request = held();
    reviewEntry.mockReturnValueOnce(request.promise);
    renderWithRouter(<PendingReviewTab />);
    fireEvent.click(screen.getByRole('button', { name: `Reject ${jordan}` }));
    fireEvent.change(screen.getByRole('textbox', { name: 'Reason for rejecting' }), {
      target: { value: 'Not on the roster' },
    });

    const reject = screen.getByRole('button', { name: 'Reject' });
    fireEvent.click(reject);
    fireEvent.click(reject);
    await act(async () => {
      request.release();
      await request.promise;
    });

    expect(reviewEntry).toHaveBeenCalledTimes(1);
  });

  it('bulk approves once', async () => {
    let release: (count: number) => void = () => undefined;
    bulkApprove.mockReturnValueOnce(
      new Promise<number>((resolve) => {
        release = resolve;
      })
    );
    renderWithRouter(<PendingReviewTab />);
    fireEvent.click(screen.getByRole('checkbox', { name: `Select ${jordan}` }));

    const button = screen.getByRole('button', { name: /Approve 1 Selected/ });
    fireEvent.click(button);
    fireEvent.click(button);
    await act(async () => {
      release(1);
      await Promise.resolve();
    });

    expect(bulkApprove).toHaveBeenCalledTimes(1);
  });
});

describe('the pager', () => {
  it('steps back when the page it is on has emptied', async () => {
    store.current = { ...store.current, allEntriesTotal: 30 };
    const view = renderWithRouter(<PendingReviewTab />);
    fireEvent.click(screen.getByRole('button', { name: /Next/ }));
    await waitFor(() => expect(fetchAllEntries).toHaveBeenLastCalledWith(expect.objectContaining({ skip: 25 })));

    // The last entry on page 2 was approved; the reload of page 2 is empty.
    store.current = { ...store.current, allEntries: [], allEntriesTotal: 25 };
    view.rerender(<PendingReviewTab />);

    await waitFor(() => expect(fetchAllEntries).toHaveBeenLastCalledWith(expect.objectContaining({ skip: 0 })));
  });
});
