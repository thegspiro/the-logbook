/**
 * An officer correcting a pending entry sends its category only when it was
 * changed. Re-sending an unchanged category the department has since retired
 * was refused ("Category is no longer active"), so such an entry could not be
 * corrected at all; members' own edit form already behaves this way.
 */

import { fireEvent, screen, waitFor } from '@testing-library/react';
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
  adminHoursSeedService: { seedDefaults: vi.fn() },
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

const editEntry = vi.fn();

beforeEach(() => {
  editEntry.mockReset();
  editEntry.mockResolvedValue(undefined);
  store.current = {
    // The entry's category has since been retired.
    categories: [category({ isActive: false }), category({ id: 'cat-2', name: 'Fundraising' })],
    allEntries: [entry()],
    allEntriesTotal: 1,
    entriesLoading: false,
    fetchAllEntries: vi.fn(),
    editEntry,
    reviewEntry: vi.fn(),
    bulkApprove: vi.fn(),
  };
});

const who = "Jordan Avery's Station Maintenance on 10/14/2026";

describe('What the system recorded about an entry', () => {
  it('shows the reviewer the closing note and a member changing the times', () => {
    store.current = {
      ...store.current,
      allEntries: [
        entry({
          entryMethod: 'qr_scan',
          description: 'Sorting the files',
          systemNote: 'Auto-closed: exceeded 2.0h session limit',
          timesChangedByMember: true,
        }),
      ],
    };
    renderWithRouter(<PendingReviewTab />);

    expect(screen.getByText('Auto-closed: exceeded 2.0h session limit')).toBeInTheDocument();
    expect(screen.getByText('Times changed by member')).toBeInTheDocument();
    expect(screen.getByText('Sorting the files')).toBeInTheDocument();
  });

  it('says nothing about an entry with neither', () => {
    renderWithRouter(<PendingReviewTab />);

    expect(screen.getByText('Jordan Avery')).toBeInTheDocument();
    expect(screen.queryByText('Times changed by member')).not.toBeInTheDocument();
  });
});

describe('Pending review edit', () => {
  it('does not re-send an unchanged category, which the server refuses once it is retired', async () => {
    renderWithRouter(<PendingReviewTab />);

    fireEvent.click(screen.getByRole('button', { name: `Edit ${who}` }));
    fireEvent.click(screen.getByRole('button', { name: /Save Changes/ }));

    await waitFor(() => expect(editEntry).toHaveBeenCalledTimes(1));
    const payload = editEntry.mock.calls[0]?.[1] as Record<string, unknown>;
    expect(payload).not.toHaveProperty('category_id');
    // Unchanged times are not re-sent either (pass 8): the form holds them to
    // the minute, so re-sending moved a clocked entry's seconds.
    expect(payload).not.toHaveProperty('clock_in_at');
    expect(payload).not.toHaveProperty('clock_out_at');
  });

  // App review B15 pass 8: a description fix re-sent both times at minute
  // precision, so a QR entry clocked at 09:00:40 was rewritten to 09:00 and
  // its duration could move by a minute.
  it('sends only the time that was changed', async () => {
    renderWithRouter(<PendingReviewTab />);

    fireEvent.click(screen.getByRole('button', { name: `Edit ${who}` }));
    fireEvent.click(screen.getByRole('button', { name: '1 hour' }));
    fireEvent.click(screen.getByRole('button', { name: /Save Changes/ }));

    await waitFor(() => expect(editEntry).toHaveBeenCalledTimes(1));
    const payload = editEntry.mock.calls[0]?.[1] as Record<string, unknown>;
    expect(payload).not.toHaveProperty('clock_in_at');
    expect(payload.clock_out_at).toBe('2026-10-15T00:30:00.000Z');
  });
});

// App review B15 pass 7: opening Deny on a second entry while the first's
// reason was typed carried that reason over, so one tap filed it against the
// wrong member.
describe('Pending review reject', () => {
  it("opens each entry's rejection with an empty reason", () => {
    store.current = {
      ...store.current,
      allEntries: [entry(), entry({ id: 'e-2', userName: 'Sam Rivera' })],
      allEntriesTotal: 2,
    };
    renderWithRouter(<PendingReviewTab />);

    fireEvent.click(screen.getByRole('button', { name: `Deny ${who}` }));
    fireEvent.change(screen.getByRole('textbox', { name: 'Reason for rejecting' }), {
      target: { value: 'Not on the roster' },
    });
    fireEvent.click(screen.getByRole('button', { name: "Deny Sam Rivera's Station Maintenance on 10/14/2026" }));

    expect(screen.getByRole('textbox', { name: 'Reason for rejecting' })).toHaveValue('');
  });
});
