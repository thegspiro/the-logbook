/**
 * App review B14 pass 8, the grants dashboard:
 *
 * - Recent Donations read "Unknown" for a gift from a directory donor, which
 *   stores only the donor's id (the Donations page names them; W69).
 * - The pipeline chips left out Internal Review and Denied, so applications
 *   in either were counted nowhere on the dashboard.
 * - A failed load showed every figure as $0 and 0 under a banner that cleared
 *   itself after ten seconds, leaving an empty-looking dashboard.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';

const { storeState, listDonors, fetchDashboard } = vi.hoisted(() => {
  const state: { current: Record<string, unknown> } = { current: {} };
  return {
    storeState: state,
    listDonors: vi.fn(),
    fetchDashboard: vi.fn(),
  };
});

vi.mock('../../../hooks/useTimezone', () => ({ useTimezone: () => 'UTC' }));
vi.mock('../../../stores/authStore', () => ({
  useAuthStore: (selector: (s: { checkPermission: (p: string) => boolean }) => unknown) =>
    selector({ checkPermission: () => false }),
}));
vi.mock('../store/grantsStore', () => ({ useGrantsStore: () => storeState.current }));
vi.mock('../services/api', () => ({
  fundraisingService: { listDonors: (...a: unknown[]) => listDonors(...a) as unknown },
}));

import GrantsDashboardPage from './GrantsDashboardPage';

const donation = (overrides: Record<string, unknown>) => ({
  id: 'd1',
  donorId: null,
  donorName: null,
  isAnonymous: false,
  amount: '100.00',
  donationDate: '2026-11-01T00:00:00Z',
  campaignId: null,
  paymentMethod: 'check',
  ...overrides,
});

const dashboard = (overrides: Record<string, unknown> = {}) => ({
  activeGrants: 0,
  pendingApplications: 0,
  totalGrantFunding: 0,
  totalRaisedYtd: 0,
  totalRaised12Mo: 0,
  activeCampaignsCount: 0,
  activeCampaigns: [],
  recentDonations: [],
  upcomingDeadlines: [],
  complianceTasksDue: [],
  outstandingPledges: 0,
  totalDonors: 0,
  pipelineSummary: [],
  ...overrides,
});

const renderPage = () =>
  render(
    <MemoryRouter>
      <GrantsDashboardPage />
    </MemoryRouter>
  );

describe('GrantsDashboardPage (pass 8)', () => {
  beforeEach(() => {
    listDonors.mockReset();
    listDonors.mockResolvedValue([
      { id: 'donor-1', donorType: 'individual', firstName: 'Ann', lastName: 'Lee', companyName: null },
    ]);
    fetchDashboard.mockReset();
    fetchDashboard.mockResolvedValue(undefined);
    storeState.current = {
      dashboard: dashboard(),
      isLoading: false,
      error: null,
      fetchDashboard,
      clearError: () => undefined,
    };
  });

  it('names a directory donor in Recent Donations', async () => {
    storeState.current = {
      ...storeState.current,
      dashboard: dashboard({
        recentDonations: [donation({ id: 'd1', donorId: 'donor-1' }), donation({ id: 'd2', donorName: 'Walk In' })],
      }),
    };
    renderPage();

    const table = screen.getByRole('table');
    expect(await within(table).findByText('Ann Lee')).toBeInTheDocument();
    expect(within(table).getByText('Walk In')).toBeInTheDocument();
    expect(within(table).queryByText('Unknown')).not.toBeInTheDocument();
  });

  it('does not read the donor directory when every gift already carries a name', () => {
    storeState.current = {
      ...storeState.current,
      dashboard: dashboard({ recentDonations: [donation({ donorName: 'Walk In' })] }),
    };
    renderPage();

    expect(listDonors).not.toHaveBeenCalled();
  });

  it('counts Internal Review and Denied in the pipeline', () => {
    storeState.current = {
      ...storeState.current,
      dashboard: dashboard({
        pipelineSummary: [
          { status: 'internal_review', count: 2, total_requested: 0 },
          { status: 'denied', count: 3, total_requested: 0 },
        ],
      }),
    };
    renderPage();

    expect(screen.getByRole('link', { name: 'Internal Review 2' })).toHaveAttribute(
      'href',
      '/grants/applications?status=internal_review'
    );
    expect(screen.getByRole('link', { name: 'Denied 3' })).toHaveAttribute(
      'href',
      '/grants/applications?status=denied'
    );
  });

  it('says the dashboard could not be loaded rather than showing zeros', async () => {
    storeState.current = {
      ...storeState.current,
      dashboard: null,
      error: 'Failed to load grants dashboard',
    };
    const user = userEvent.setup();
    renderPage();

    expect(await screen.findByText('The dashboard could not be loaded.')).toBeInTheDocument();
    expect(screen.queryByText('Total Grant Funding')).not.toBeInTheDocument();
    fetchDashboard.mockClear();
    await user.click(screen.getByRole('button', { name: 'Try again' }));
    expect(fetchDashboard).toHaveBeenCalledTimes(1);
  });
});
