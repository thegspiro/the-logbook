/**
 * App review B15 pass 8 — a failed load is not an empty one.
 *
 * Every list and summary in the module fell through to its empty state when
 * its load failed: "No entries pending review", "No hours logged this month",
 * "No active sessions right now". Each reads as a fact about the department,
 * when all that is known is that the server did not answer. Each now says the
 * load failed and offers it again.
 */

import { fireEvent, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderWithRouter } from '../../test/utils';
import ActiveSessionsTab from './components/ActiveSessionsTab';
import AllEntriesTab from './components/AllEntriesTab';
import PendingReviewTab from './components/PendingReviewTab';
import SummaryTab from './components/SummaryTab';
import AdminHoursPage from './pages/AdminHoursPage';

const fetchAllEntries = vi.fn();
const fetchMyEntries = vi.fn();
const fetchMySummary = vi.fn();
const fetchSummary = vi.fn();
const fetchActiveSessions = vi.fn();
let failed: Record<string, boolean>;

const state = () => ({
  categories: [],
  myEntries: [],
  myEntriesTotal: 0,
  allEntries: [],
  allEntriesTotal: 0,
  entriesLoading: false,
  activeSession: null,
  activeSessionLoading: false,
  activeSessions: [],
  activeSessionsLoading: false,
  summary: null,
  mySummary: null,
  mySummaryLoading: false,
  error: null,
  myEntriesLoadFailed: false,
  allEntriesLoadFailed: false,
  mySummaryLoadFailed: false,
  summaryLoadFailed: false,
  activeSessionsLoadFailed: false,
  ...failed,
  fetchCategories: vi.fn(),
  fetchActiveSession: vi.fn(),
  fetchMyEntries,
  fetchMySummary,
  fetchAllEntries,
  fetchSummary,
  fetchActiveSessions,
  editEntry: vi.fn(),
  reviewEntry: vi.fn(),
  bulkApprove: vi.fn(),
  forceClockOut: vi.fn(),
  clockOut: vi.fn(),
  clearError: vi.fn(),
});

vi.mock('./store/adminHoursStore', () => ({
  useAdminHoursStore: (selector?: (s: unknown) => unknown) => (selector ? selector(state()) : state()),
}));
vi.mock('../../stores/authStore', () => ({
  useAuthStore: (selector: (s: unknown) => unknown) => selector({ user: { id: 'member-1' } }),
}));
vi.mock('../../hooks/useTimezone', () => ({ useTimezone: () => 'America/New_York' }));
vi.mock('./services/api', () => ({
  adminHoursEntryService: { exportCsv: vi.fn(), createManual: vi.fn() },
  adminHoursComplianceService: { getUserCompliance: () => Promise.resolve([]) },
}));

beforeEach(() => {
  for (const fn of [fetchAllEntries, fetchMyEntries, fetchMySummary, fetchSummary, fetchActiveSessions]) {
    fn.mockReset();
    fn.mockResolvedValue(undefined);
  }
  failed = {};
});

describe('Pending Review', () => {
  it('says the entries could not be loaded rather than that none are pending', () => {
    failed = { allEntriesLoadFailed: true };
    renderWithRouter(<PendingReviewTab />);

    expect(screen.queryByText('No entries pending review')).not.toBeInTheDocument();
    expect(screen.getByRole('alert')).toHaveTextContent(/could not be loaded/i);
  });

  it('loads the same page again from Try again', () => {
    failed = { allEntriesLoadFailed: true };
    renderWithRouter(<PendingReviewTab />);
    fetchAllEntries.mockClear();

    fireEvent.click(screen.getByRole('button', { name: /try again/i }));

    expect(fetchAllEntries).toHaveBeenCalledWith(expect.objectContaining({ status: 'pending', skip: 0 }));
  });
});

describe('All Entries', () => {
  it('says the entries could not be loaded rather than that there are none', () => {
    failed = { allEntriesLoadFailed: true };
    renderWithRouter(<AllEntriesTab />);

    expect(screen.queryByText('No entries found')).not.toBeInTheDocument();
    expect(screen.getByRole('alert')).toHaveTextContent(/could not be loaded/i);
  });
});

describe('Active Sessions', () => {
  it('says the sessions could not be loaded rather than that nobody is clocked in', () => {
    failed = { activeSessionsLoadFailed: true };
    renderWithRouter(<ActiveSessionsTab />);

    expect(screen.queryByText('No active sessions right now')).not.toBeInTheDocument();
    expect(screen.getByRole('alert')).toHaveTextContent(/could not be loaded/i);
  });
});

describe('Summary', () => {
  it('says the summary could not be loaded rather than loading for ever', () => {
    failed = { summaryLoadFailed: true };
    renderWithRouter(<SummaryTab />);

    expect(screen.queryByText(/Loading summary/)).not.toBeInTheDocument();
    expect(screen.getByRole('alert')).toHaveTextContent(/could not be loaded/i);
  });
});

describe('My Admin Hours', () => {
  it("says the member's totals could not be loaded rather than that nothing was logged", async () => {
    failed = { mySummaryLoadFailed: true };
    renderWithRouter(<AdminHoursPage />);
    await waitFor(() => expect(fetchMySummary).toHaveBeenCalled());

    expect(screen.queryByText(/No hours logged this month/)).not.toBeInTheDocument();
    expect(screen.getByText(/your totals could not be loaded/i)).toBeInTheDocument();
    // Approved and awaiting-review cards reading 0 would be the same false fact.
    expect(screen.queryByText('Awaiting review')).not.toBeInTheDocument();
  });

  it('loads the totals again from Try again', async () => {
    failed = { mySummaryLoadFailed: true };
    renderWithRouter(<AdminHoursPage />);
    await waitFor(() => expect(fetchMySummary).toHaveBeenCalled());
    fetchMySummary.mockClear();

    fireEvent.click(screen.getByRole('button', { name: /try again/i }));

    expect(fetchMySummary).toHaveBeenCalledWith(expect.objectContaining({ userId: 'member-1' }));
  });

  it("says the member's entries could not be loaded rather than that none match the filters", async () => {
    failed = { myEntriesLoadFailed: true };
    renderWithRouter(<AdminHoursPage />);
    await waitFor(() => expect(fetchMyEntries).toHaveBeenCalled());

    expect(screen.queryByText('No hours match these filters')).not.toBeInTheDocument();
    expect(screen.getByText(/your entries could not be loaded/i)).toBeInTheDocument();
  });
});
