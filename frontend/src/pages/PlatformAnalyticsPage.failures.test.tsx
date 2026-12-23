/** A failed load, refresh or export of Platform Analytics says so. */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';

const getAnalytics = vi.fn();
const exportAnalytics = vi.fn();
const toastError = vi.fn();
vi.mock('../services/api', () => ({
  platformAnalyticsService: {
    getAnalytics: () => getAnalytics() as unknown,
    exportAnalytics: () => exportAnalytics() as unknown,
  },
}));
vi.mock('../hooks/useTimezone', () => ({ useTimezone: () => 'UTC' }));
vi.mock('react-hot-toast', () => ({ default: { error: (...a: unknown[]) => toastError(...a) as unknown } }));

import PlatformAnalyticsPage from './PlatformAnalyticsPage';

const ANALYTICS = {
  totalUsers: 4321,
  activeUsers: 3,
  inactiveUsers: 17,
  newUsersLast30Days: 0,
  adoptionRate: 15,
  loginTrend: [],
  modules: [],
  totalEvents: 0,
  eventsLast30Days: 0,
  totalCheckIns: 0,
  trainingHoursLast30Days: 0,
  formsSubmittedLast30Days: 0,
  errorsLast7Days: 0,
  errorTrend: [],
  topErrorTypes: {},
  totalDocuments: 0,
  documentsLast30Days: 0,
  generatedAt: '2026-10-23T01:04:00Z',
};

const show = () =>
  render(
    <MemoryRouter>
      <PlatformAnalyticsPage />
    </MemoryRouter>
  );

describe('PlatformAnalyticsPage failures', () => {
  beforeEach(() => {
    getAnalytics.mockReset();
    getAnalytics.mockResolvedValue(structuredClone(ANALYTICS));
    exportAnalytics.mockReset();
    toastError.mockReset();
  });

  it('says why the first load failed', async () => {
    getAnalytics.mockReset();
    getAnalytics.mockRejectedValue(new Error('The server is restarting'));
    show();

    expect(await screen.findByText('The server is restarting')).toBeInTheDocument();
    expect(screen.queryByText('No analytics data available')).not.toBeInTheDocument();
  });

  it('keeps the figures when a refresh fails, and says they may be old', async () => {
    const user = userEvent.setup();
    show();
    await screen.findByText('Total Users');
    getAnalytics.mockReset();
    getAnalytics.mockRejectedValue(new Error('offline'));

    await user.click(screen.getByRole('button', { name: 'Refresh' }));

    expect(await screen.findByText(/could not be refreshed/)).toBeInTheDocument();
    expect(screen.getByText('Total Users')).toBeInTheDocument();
  });

  it('says when the export failed', async () => {
    const user = userEvent.setup();
    exportAnalytics.mockRejectedValue(new Error('offline'));
    show();

    await user.click(await screen.findByRole('button', { name: 'Export' }));

    await vi.waitFor(() => expect(toastError).toHaveBeenCalledWith('offline'));
  });
});
