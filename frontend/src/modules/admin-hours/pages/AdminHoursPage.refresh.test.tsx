/**
 * App review B15 pass 8 — what My Admin Hours re-reads, and when.
 *
 * - Requirement progress was read once, on arrival. A clock-out on a category
 *   that approves automatically credits hours at once, and the requirement
 *   bars kept the figure from before it.
 * - Every status, category or page change re-fetched the running session with
 *   the entries; while it loaded, the clocked-in card vanished and the page
 *   jumped up by its height, then back.
 */

import { fireEvent, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderWithRouter } from '../../../test/utils';
import type { AdminHoursActiveSession, AdminHoursComplianceItem } from '../types';
import AdminHoursPage from './AdminHoursPage';

const fetchMySummary = vi.fn();
const fetchMyEntries = vi.fn();
const fetchCategories = vi.fn();
const fetchActiveSession = vi.fn();
const clockOut = vi.fn();
const createManual = vi.fn();
const getUserCompliance = vi.fn<() => Promise<AdminHoursComplianceItem[]>>();
let activeSession: AdminHoursActiveSession | null;

const storeState = () => ({
  categories: [{ id: 'category-1', name: 'Administration', maxHoursPerSession: null, isActive: true }],
  myEntries: [],
  myEntriesTotal: 0,
  entriesLoading: false,
  activeSession,
  activeSessionLoading: false,
  mySummary: null,
  mySummaryLoading: false,
  error: null,
  fetchCategories,
  fetchMyEntries,
  fetchActiveSession,
  clockOut,
  fetchMySummary,
  clearError: vi.fn(),
});

vi.mock('../store/adminHoursStore', () => ({
  useAdminHoursStore: () => storeState(),
}));
vi.mock('../../../stores/authStore', () => ({
  useAuthStore: (selector: (state: unknown) => unknown) => selector({ user: { id: 'member-1' } }),
}));
vi.mock('../../../hooks/useTimezone', () => ({ useTimezone: () => 'America/New_York' }));
vi.mock('../services/api', () => ({
  adminHoursEntryService: { createManual: (...a: unknown[]) => createManual(...a) as unknown },
  adminHoursComplianceService: { getUserCompliance: () => getUserCompliance() },
}));

beforeEach(() => {
  for (const fn of [fetchMySummary, fetchMyEntries, fetchCategories, fetchActiveSession, clockOut, createManual]) {
    fn.mockReset();
    fn.mockResolvedValue(undefined);
  }
  getUserCompliance.mockReset();
  getUserCompliance.mockResolvedValue([]);
  activeSession = null;
});

describe('requirement progress', () => {
  it('is read again after a clock-out', async () => {
    activeSession = {
      id: 'entry-1',
      categoryId: 'category-1',
      categoryName: 'Administration',
      categoryColor: null,
      clockInAt: '2026-11-26T12:00:00Z',
      elapsedMinutes: 10,
      maxSessionMinutes: null,
    };
    renderWithRouter(<AdminHoursPage />);
    await waitFor(() => expect(getUserCompliance).toHaveBeenCalledTimes(1));

    fireEvent.click(screen.getByRole('button', { name: /clock out/i }));

    await waitFor(() => expect(clockOut).toHaveBeenCalledWith('entry-1'));
    await waitFor(() => expect(getUserCompliance).toHaveBeenCalledTimes(2));
  });

  it('is read again after hours are logged by hand', async () => {
    renderWithRouter(<AdminHoursPage />);
    await waitFor(() => expect(getUserCompliance).toHaveBeenCalledTimes(1));
    fireEvent.click(screen.getByRole('button', { name: /log hours manually/i }));
    fireEvent.change(screen.getByLabelText('Category *'), { target: { value: 'category-1' } });
    fireEvent.change(await screen.findByLabelText('Start Time *'), { target: { value: '2026-09-01' } });
    fireEvent.click(screen.getByRole('button', { name: '2 hours' }));

    fireEvent.click(screen.getByRole('button', { name: 'Submit for review' }));

    await waitFor(() => expect(createManual).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(getUserCompliance).toHaveBeenCalledTimes(2));
  });
});

describe('a filter change', () => {
  it('re-reads the entries but not the running session or the categories', async () => {
    renderWithRouter(<AdminHoursPage />);
    await waitFor(() => expect(fetchActiveSession).toHaveBeenCalledTimes(1));
    fetchMyEntries.mockClear();

    fireEvent.change(screen.getByRole('combobox', { name: 'Filter entries by status' }), {
      target: { value: 'pending' },
    });

    await waitFor(() => expect(fetchMyEntries).toHaveBeenCalledWith(expect.objectContaining({ status: 'pending' })));
    expect(fetchActiveSession).toHaveBeenCalledTimes(1);
    expect(fetchCategories).toHaveBeenCalledTimes(1);
  });

  it('does not re-read the totals when only the entry filters changed', async () => {
    renderWithRouter(<AdminHoursPage />);
    await waitFor(() => expect(fetchMySummary).toHaveBeenCalledTimes(1));

    fireEvent.change(screen.getByRole('combobox', { name: 'Filter entries by status' }), {
      target: { value: 'pending' },
    });

    await waitFor(() => expect(fetchMyEntries).toHaveBeenCalledWith(expect.objectContaining({ status: 'pending' })));
    expect(fetchMySummary).toHaveBeenCalledTimes(1);
  });
});
