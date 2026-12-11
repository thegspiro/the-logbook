/**
 * AH2-4 (app-review B15 pass 6/7, re-verified open by security-review
 * AH-21 passes 6-18): `bulk_approve` has always computed `skipped_self`
 * (an entry the officer owns, left pending for another approver), but the
 * endpoint response and this screen's toast both discarded it — "Approved 3
 * entries" from a 5-entry selection, with nothing saying why 2 were left.
 * This pass wires the already-computed count through the API response and
 * onto the toast, closing the "silently" half of AH2-4 (the broader
 * decision — hiding or disabling the control on one's own entries — stays
 * open, recorded in KNOWN_LIMITATIONS.md).
 */

import { fireEvent, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderWithRouter } from '../../../test/utils';
import type { AdminHoursEntry } from '../types';
import PendingReviewTab from './PendingReviewTab';

const { store, toastSuccess } = vi.hoisted(() => {
  const state: { current: Record<string, unknown> } = { current: {} };
  return { store: state, toastSuccess: vi.fn() };
});

vi.mock('react-hot-toast', () => ({ default: { success: toastSuccess, error: vi.fn() } }));

vi.mock('../store/adminHoursStore', () => ({
  useAdminHoursStore: (selector: (state: unknown) => unknown) => selector(store.current),
}));
vi.mock('../services/api', () => ({
  adminHoursEntryService: { exportCsv: vi.fn() },
  adminHoursSeedService: { seedDefaults: vi.fn() },
}));
vi.mock('../../../hooks/useTimezone', () => ({ useTimezone: () => 'America/Chicago' }));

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

const bulkApprove = vi.fn();

beforeEach(() => {
  toastSuccess.mockReset();
  bulkApprove.mockReset();
  store.current = {
    categories: [],
    allEntries: [entry({ id: 'e-1' }), entry({ id: 'e-2', userId: 'u-2', userName: 'Sam Lee' })],
    allEntriesTotal: 2,
    entriesLoading: false,
    fetchAllEntries: vi.fn(),
    editEntry: vi.fn(),
    reviewEntry: vi.fn(),
    bulkApprove,
  };
});

describe('Pending review bulk approve', () => {
  it('says how many were left for another approver when some were skipped', async () => {
    bulkApprove.mockResolvedValue({ approvedCount: 1, skippedSelf: 1 });
    renderWithRouter(<PendingReviewTab />);

    fireEvent.click(screen.getByLabelText('Select All'));
    fireEvent.click(screen.getByRole('button', { name: 'Approve 2 Selected' }));

    await waitFor(() => expect(bulkApprove).toHaveBeenCalledWith(['e-1', 'e-2']));
    expect(toastSuccess).toHaveBeenCalledWith('Approved 1 entry (1 of your own left for another approver)');
  });

  it('says how many had already left the queue', async () => {
    // AH2-48: another officer reviewed one of these, or its member withdrew
    // it, after the page loaded. The server skips it; the toast must not read
    // as though the whole selection was handled.
    store.current = {
      ...store.current,
      allEntries: [
        entry({ id: 'e-1' }),
        entry({ id: 'e-2', userId: 'u-2', userName: 'Sam Lee' }),
        entry({ id: 'e-3', userId: 'u-3', userName: 'Riley Cho' }),
      ],
      allEntriesTotal: 3,
    };
    bulkApprove.mockResolvedValue({ approvedCount: 1, skippedSelf: 1 });
    renderWithRouter(<PendingReviewTab />);

    fireEvent.click(screen.getByLabelText('Select All'));
    fireEvent.click(screen.getByRole('button', { name: 'Approve 3 Selected' }));

    await waitFor(() => expect(bulkApprove).toHaveBeenCalledWith(['e-1', 'e-2', 'e-3']));
    expect(toastSuccess).toHaveBeenCalledWith(
      'Approved 1 entry (1 of your own left for another approver; 1 no longer pending)'
    );
  });

  it('says only the approved count when nothing was skipped', async () => {
    bulkApprove.mockResolvedValue({ approvedCount: 2, skippedSelf: 0 });
    renderWithRouter(<PendingReviewTab />);

    fireEvent.click(screen.getByLabelText('Select All'));
    fireEvent.click(screen.getByRole('button', { name: 'Approve 2 Selected' }));

    await waitFor(() => expect(bulkApprove).toHaveBeenCalledWith(['e-1', 'e-2']));
    expect(toastSuccess).toHaveBeenCalledWith('Approved 2 entries');
  });
});
