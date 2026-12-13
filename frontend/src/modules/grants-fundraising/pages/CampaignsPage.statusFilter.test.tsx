/**
 * Regression test: the dashboard's "Active Campaigns" KPI card links to
 * `/grants/campaigns?status=active`, but this page never read the query
 * string — `statusFilter` always started `''`, so the link silently landed
 * on the unfiltered list instead of the filtered one.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { ConfirmProvider } from '@/contexts/ConfirmContext';

const mockCheckPermission = vi.fn();
const mockListCampaigns = vi.fn();

vi.mock('../../../stores/authStore', () => {
  const state = { checkPermission: (...args: unknown[]) => mockCheckPermission(...args) as boolean };
  return { useAuthStore: (selector?: (s: typeof state) => unknown) => (selector ? selector(state) : state) };
});
vi.mock('../../../hooks/useTimezone', () => ({ useTimezone: () => 'UTC' }));
vi.mock('../services/api', () => ({
  fundraisingService: {
    listCampaigns: (...args: unknown[]) => mockListCampaigns(...args) as unknown,
    listPublicNamesWaiting: () => Promise.resolve([]),
  },
}));

import CampaignsPage from './CampaignsPage';

describe('CampaignsPage — status filter from the URL', () => {
  beforeEach(() => {
    mockCheckPermission.mockReset();
    mockCheckPermission.mockReturnValue(true);
    mockListCampaigns.mockReset();
    mockListCampaigns.mockResolvedValue([]);
  });

  it('applies ?status=active from the dashboard link as the initial filter', async () => {
    render(
      <ConfirmProvider>
        <MemoryRouter initialEntries={['/grants/campaigns?status=active']}>
          <CampaignsPage />
        </MemoryRouter>
      </ConfirmProvider>
    );

    await waitFor(() => {
      expect(mockListCampaigns).toHaveBeenCalledWith({ status: 'active' });
    });
  });

  it('loads every campaign when no status is in the URL', async () => {
    render(
      <ConfirmProvider>
        <MemoryRouter initialEntries={['/grants/campaigns']}>
          <CampaignsPage />
        </MemoryRouter>
      </ConfirmProvider>
    );

    await waitFor(() => {
      expect(mockListCampaigns).toHaveBeenCalledWith({});
    });
  });

  it('falls back to unfiltered when the URL carries a status this page does not recognize', async () => {
    render(
      <ConfirmProvider>
        <MemoryRouter initialEntries={['/grants/campaigns?status=archived']}>
          <CampaignsPage />
        </MemoryRouter>
      </ConfirmProvider>
    );

    // A stale bookmark or a typo should not silently apply a filter that
    // matches nothing — it should behave like no filter was given at all.
    await waitFor(() => {
      expect(mockListCampaigns).toHaveBeenCalledWith({});
    });
  });

  // App review B14 pass 7: a failed load read "No campaigns yet".
  it('says the campaigns could not be loaded instead of that there are none', async () => {
    mockListCampaigns.mockRejectedValue(new Error('Server error'));
    render(
      <ConfirmProvider>
        <MemoryRouter initialEntries={['/grants/campaigns']}>
          <CampaignsPage />
        </MemoryRouter>
      </ConfirmProvider>
    );

    expect(await screen.findByRole('alert')).toHaveTextContent(/could not be loaded/i);
    expect(screen.queryByText(/No campaigns yet/)).not.toBeInTheDocument();
  });
});
