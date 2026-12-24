/**
 * The personal admin-hours view answers three questions for one member: how do
 * I stand against my requirements, what have I logged in a period I chose, and
 * what is still waiting on an approver. These cover the parts that were wrong
 * or missing before: the summary was fetched unscoped (returning the whole
 * department's hours to anyone holding admin_hours.manage), there was no way to
 * pick a period, and requirements were never shown at all.
 */

import { fireEvent, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderWithRouter } from '../../../test/utils';
import type { AdminHoursComplianceItem, AdminHoursSummary } from '../types';
import AdminHoursPage from './AdminHoursPage';
import { adminHoursEntryService } from '../services/api';

interface SummaryParams {
  userId: string;
  startDate?: string;
  endDate?: string;
}

interface EntryParams {
  startDate?: string;
  endDate?: string;
}

const fetchMySummary = vi.fn<(params: SummaryParams) => Promise<void>>();
const fetchMyEntries = vi.fn<(params?: EntryParams) => Promise<void>>();
const fetchCategories = vi.fn();
const fetchActiveSession = vi.fn();
const getUserCompliance = vi.fn<() => Promise<AdminHoursComplianceItem[]>>();

let mySummary: AdminHoursSummary | null;
let activeSessionLoading = false;

const storeState = () => ({
  categories: [
    { id: 'category-1', name: 'Administration', maxHoursPerSession: null },
    { id: 'category-2', name: 'Community outreach', maxHoursPerSession: null },
  ],
  myEntries: [],
  myEntriesTotal: 0,
  entriesLoading: false,
  activeSession: null,
  activeSessionLoading,
  mySummary,
  mySummaryLoading: false,
  error: null,
  fetchCategories,
  fetchMyEntries,
  fetchActiveSession,
  clockOut: vi.fn(),
  fetchMySummary,
  clearError: vi.fn(),
});

vi.mock('../store/adminHoursStore', () => ({
  useAdminHoursStore: () => storeState(),
}));

vi.mock('../../../stores/authStore', () => ({
  useAuthStore: (selector: (state: unknown) => unknown) => selector({ user: { id: 'member-1' } }),
}));

// Pin the department timezone so the derived UTC period bounds are stable
// regardless of the machine running the suite.
vi.mock('../../../hooks/useTimezone', () => ({
  useTimezone: () => 'America/New_York',
}));

vi.mock('../services/api', () => ({
  adminHoursEntryService: { createManual: vi.fn() },
  adminHoursComplianceService: { getUserCompliance: () => getUserCompliance() },
}));

const populatedSummary: AdminHoursSummary = {
  totalHours: 10,
  totalEntries: 4,
  approvedHours: 7,
  approvedEntries: 3,
  pendingHours: 3,
  pendingEntries: 1,
  periodStart: null,
  periodEnd: null,
  byCategory: [
    {
      categoryId: 'category-1',
      categoryName: 'Administration',
      categoryColor: '#2563eb',
      totalMinutes: 600,
      totalHours: 10,
      entryCount: 4,
    },
  ],
};

describe('AdminHoursPage', () => {
  beforeEach(() => {
    mySummary = populatedSummary;
    activeSessionLoading = false;
    vi.clearAllMocks();
    getUserCompliance.mockResolvedValue([]);
  });

  it('scopes the summary to the signed-in member', async () => {
    renderWithRouter(<AdminHoursPage />);

    await waitFor(() => expect(fetchMySummary).toHaveBeenCalled());
    const params = fetchMySummary.mock.calls[0]?.[0];
    expect(params?.userId).toBe('member-1');
  });

  it('opens on the current month, bounding both requests to it', async () => {
    renderWithRouter(<AdminHoursPage />);

    await waitFor(() => expect(fetchMySummary).toHaveBeenCalled());
    // The month a member is currently reporting against is what they open the
    // page to check; landing on their whole history buries it.
    expect(screen.getByLabelText(/showing/i)).toHaveValue('month');

    const summaryParams = fetchMySummary.mock.calls[0]?.[0];
    const entryParams = fetchMyEntries.mock.calls[0]?.[0];
    // The bound is a real UTC instant derived from a department-local
    // midnight on the first of the month, not a bare calendar date.
    expect(summaryParams?.startDate).toMatch(/^\d{4}-\d{2}-01T\d{2}:\d{2}/);
    expect(summaryParams?.startDate).toBe(entryParams?.startDate);
    expect(summaryParams?.endDate).toBe(entryParams?.endDate);
  });

  it('drops the bounds entirely when the member widens to all time', async () => {
    renderWithRouter(<AdminHoursPage />);
    await waitFor(() => expect(fetchMySummary).toHaveBeenCalled());
    fetchMySummary.mockClear();
    fetchMyEntries.mockClear();

    fireEvent.change(screen.getByLabelText(/showing/i), { target: { value: 'all' } });

    await waitFor(() => expect(fetchMySummary).toHaveBeenCalled());
    expect(fetchMySummary.mock.calls[0]?.[0]?.startDate).toBeUndefined();
    expect(fetchMySummary.mock.calls[0]?.[0]?.endDate).toBeUndefined();
    expect(fetchMyEntries.mock.calls[0]?.[0]?.startDate).toBeUndefined();
    expect(fetchMyEntries.mock.calls[0]?.[0]?.endDate).toBeUndefined();
  });

  it('requests the same period for the totals and the entry list', async () => {
    renderWithRouter(<AdminHoursPage />);
    await waitFor(() => expect(fetchMySummary).toHaveBeenCalled());
    fetchMySummary.mockClear();
    fetchMyEntries.mockClear();

    fireEvent.change(screen.getByLabelText(/showing/i), { target: { value: 'year' } });

    await waitFor(() => expect(fetchMySummary).toHaveBeenCalled());
    const summaryParams = fetchMySummary.mock.calls[0]?.[0];
    const entryParams = fetchMyEntries.mock.calls[0]?.[0];
    expect(summaryParams?.startDate).toBe(entryParams?.startDate);
    expect(summaryParams?.endDate).toBe(entryParams?.endDate);
    // A named window bounds on a real UTC instant derived from a
    // department-local midnight, not a bare calendar date.
    expect(summaryParams?.startDate).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/);
  });

  it('shows approved and pending hours separately', async () => {
    renderWithRouter(<AdminHoursPage />);

    expect(await screen.findByText('Awaiting review')).toBeInTheDocument();
    expect(screen.getByText('3 entries credited')).toBeInTheDocument();
    expect(screen.getByText('1 entry with an approver')).toBeInTheDocument();
    expect(screen.getByText('4 entries, approved and pending')).toBeInTheDocument();
  });

  it('names the categories with no hours instead of tiling a zero for each', async () => {
    renderWithRouter(<AdminHoursPage />);

    expect(await screen.findByText(/No hours this month for: Community outreach/)).toBeInTheDocument();
  });

  it('renders requirement progress when the department has set requirements', async () => {
    getUserCompliance.mockResolvedValue([
      {
        categoryId: 'category-1',
        categoryName: 'Administration',
        categoryColor: '#2563eb',
        requiredHours: 24,
        baseRequiredHours: 24,
        waivedMonths: 0,
        excused: false,
        loggedHours: 7,
        frequency: 'annual',
        status: 'at_risk',
        periodStart: '2026-01-01T00:00:00+00:00',
        periodEnd: '2026-12-31T00:00:00+00:00',
      },
    ]);

    renderWithRouter(<AdminHoursPage />);

    expect(await screen.findByText('My requirements')).toBeInTheDocument();
    expect(screen.getByText('7 / 24 hrs')).toBeInTheDocument();
    expect(screen.getByText(/17 hrs still needed/)).toBeInTheDocument();
    expect(screen.getByText('At risk')).toBeInTheDocument();
  });

  it('does not call a requirement met on the strength of the rounded display', async () => {
    // 7.9 rounds to the quarter as 8, which against a requirement of 8 would
    // print "Requirement met" beside a badge still reading behind — and a
    // member who believes they are done stops logging. The shown figure is
    // held below the target instead, so the row still subtracts to the gap.
    getUserCompliance.mockResolvedValue([
      {
        categoryId: 'category-1',
        categoryName: 'Administration',
        categoryColor: '#2563eb',
        requiredHours: 8,
        baseRequiredHours: 8,
        waivedMonths: 0,
        excused: false,
        loggedHours: 7.9,
        frequency: 'annual',
        status: 'at_risk',
        periodStart: '2026-01-01T00:00:00+00:00',
        periodEnd: '2026-12-31T00:00:00+00:00',
      },
    ]);

    renderWithRouter(<AdminHoursPage />);

    expect(await screen.findByText('7.75 / 8 hrs')).toBeInTheDocument();
    expect(screen.getByText(/0.25 hrs still needed/)).toBeInTheDocument();
    expect(screen.queryByText(/Requirement met/)).not.toBeInTheDocument();
  });

  it('never prints negative logged hours against a sub-quarter requirement', async () => {
    // required_hours takes any positive float. Holding the shown figure an
    // increment below a 0.1-hour target would put it at -0.15, so the floor is
    // zero and the target itself is shown as configured rather than rounded.
    getUserCompliance.mockResolvedValue([
      {
        categoryId: 'category-1',
        categoryName: 'Administration',
        categoryColor: '#2563eb',
        requiredHours: 0.1,
        baseRequiredHours: 0.1,
        waivedMonths: 0,
        excused: false,
        loggedHours: 0,
        frequency: 'annual',
        status: 'behind',
        periodStart: '2026-01-01T00:00:00+00:00',
        periodEnd: '2026-12-31T00:00:00+00:00',
      },
    ]);

    renderWithRouter(<AdminHoursPage />);

    expect(await screen.findByText('0 / 0.1 hrs')).toBeInTheDocument();
    expect(screen.getByText(/0.1 hrs still needed/)).toBeInTheDocument();
    expect(screen.queryByText(/-0/)).not.toBeInTheDocument();
  });

  it('calls a requirement met once the raw hours reach it', async () => {
    getUserCompliance.mockResolvedValue([
      {
        categoryId: 'category-1',
        categoryName: 'Administration',
        categoryColor: '#2563eb',
        requiredHours: 8,
        baseRequiredHours: 8,
        waivedMonths: 0,
        excused: false,
        loggedHours: 8.1,
        frequency: 'annual',
        status: 'compliant',
        periodStart: '2026-01-01T00:00:00+00:00',
        periodEnd: '2026-12-31T00:00:00+00:00',
      },
    ]);

    renderWithRouter(<AdminHoursPage />);

    expect(await screen.findByText('8 / 8 hrs')).toBeInTheDocument();
    expect(screen.getByText(/Requirement met/)).toBeInTheDocument();
  });

  it('omits the requirements section when the department has set none', async () => {
    renderWithRouter(<AdminHoursPage />);

    await waitFor(() => expect(fetchMySummary).toHaveBeenCalled());
    expect(screen.queryByText('My requirements')).not.toBeInTheDocument();
  });

  it('tells a member with no hours what to do instead of showing an empty breakdown', async () => {
    mySummary = { ...populatedSummary, totalEntries: 0, totalHours: 0, byCategory: [] };

    renderWithRouter(<AdminHoursPage />);

    expect(await screen.findByText(/No hours logged this month/)).toBeInTheDocument();
    expect(screen.queryByText('Where my hours went')).not.toBeInTheDocument();
  });
});

describe('AdminHoursPage manual entry times', () => {
  beforeEach(() => {
    mySummary = populatedSummary;
    vi.clearAllMocks();
    getUserCompliance.mockReset();
    getUserCompliance.mockResolvedValue([]);
  });

  /** Opens the form and returns its two date inputs. */
  const openForm = async () => {
    renderWithRouter(<AdminHoursPage />);
    fireEvent.click(screen.getByRole('button', { name: /log hours manually/i }));
    return {
      // Exact: the time selects are named "Start time hour" etc. since W70.
      start: await screen.findByLabelText('Start Time *'),
      end: screen.getByLabelText('End Time *'),
    };
  };

  it('lands the end on the day the member just picked for the start', async () => {
    const { start, end } = await openForm();

    fireEvent.change(start, { target: { value: '2026-09-01' } });

    // Re-typing the same date on the End field was the entire complaint.
    expect(end).toHaveValue('2026-09-01');
  });

  it('sets the end from the start when a duration is pressed', async () => {
    const { start } = await openForm();
    fireEvent.change(start, { target: { value: '2026-09-01' } });

    fireEvent.click(screen.getByRole('button', { name: '2 hours' }));

    expect(await screen.findByText('2h 0m')).toBeInTheDocument();
  });

  it('tells the member a manual entry goes to review whatever the category says', async () => {
    await openForm();

    // The backend pins every manual entry to pending (AH-1); an officer who
    // switched approval off on a category must not read that as a bug.
    expect(
      screen.getByText(/go to an officer for review before they count, whatever the category/i)
    ).toBeInTheDocument();
  });

  it("puts the server's refusal of the description under the description", async () => {
    vi.mocked(adminHoursEntryService.createManual).mockReset();
    vi.mocked(adminHoursEntryService.createManual).mockRejectedValue({
      response: {
        status: 422,
        data: { detail: [{ field: 'description', message: 'Description must be plain text.' }] },
      },
    });
    const { start } = await openForm();
    fireEvent.change(screen.getByLabelText('Category *'), { target: { value: 'category-1' } });
    fireEvent.change(start, { target: { value: '2026-09-01' } });
    fireEvent.click(screen.getByRole('button', { name: '2 hours' }));
    fireEvent.change(screen.getByLabelText('Description'), { target: { value: 'Filing <b>' } });
    fireEvent.click(screen.getByRole('button', { name: 'Submit for review' }));

    const description = screen.getByLabelText('Description');
    await waitFor(() => expect(description).toHaveAttribute('aria-invalid', 'true'));
    expect(description).toHaveAccessibleDescription('Description must be plain text.');
    expect(description).toHaveFocus();
  });

  it('will not offer a duration before there is a start to measure from', async () => {
    await openForm();

    expect(screen.getByRole('button', { name: '2 hours' })).toBeDisabled();
  });

  // The clocked-in card is drawn only while a session is open, above
  // everything else, so the rest waits for the session check rather than
  // being pushed down by its answer.
  it('keeps the page under the header invisible until the session check answers', () => {
    // jsdom applies no stylesheet, so this reads the class that hides every
    // child of the page after the header, its first.
    const HIDES_ALL_BUT_HEADER = '[&>*:not(:first-child)]:invisible';
    activeSessionLoading = true;
    const { rerender } = renderWithRouter(<AdminHoursPage />);
    const page = () => screen.getByTestId('admin-hours-page');
    expect(page()).toHaveClass(HIDES_ALL_BUT_HEADER);

    activeSessionLoading = false;
    rerender(<AdminHoursPage />);
    expect(page()).not.toHaveClass(HIDES_ALL_BUT_HEADER);
  });
});
