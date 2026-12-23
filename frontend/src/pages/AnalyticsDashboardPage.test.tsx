import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import AnalyticsDashboardPage from './AnalyticsDashboardPage';
import { analyticsService } from '../services/analytics';
import { eventService } from '../services/api';
import type { Event } from '../types/event';

vi.mock('../services/analytics', () => ({
  analyticsService: {
    getOverallMetrics: vi.fn(),
    getEventMetrics: vi.fn(),
    exportAnalytics: vi.fn(),
  },
}));

const metrics = {
  totalScans: 1,
  successfulCheckIns: 1,
  failedCheckIns: 0,
  successRate: 100,
  avgTimeToCheckIn: 5,
  deviceBreakdown: { mobile: 1, desktop: 0, tablet: 0, unknown: 0 },
  errorBreakdown: {},
  hourlyActivity: [],
};

describe('AnalyticsDashboardPage', () => {
  beforeEach(() => vi.clearAllMocks());

  it('retries the failed request when Retry is clicked', async () => {
    vi.mocked(analyticsService.getOverallMetrics)
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce(metrics);
    const user = userEvent.setup();

    render(
      <MemoryRouter>
        <AnalyticsDashboardPage />
      </MemoryRouter>
    );

    await user.click(await screen.findByRole('button', { name: 'Retry' }));

    await waitFor(() => expect(analyticsService.getOverallMetrics).toHaveBeenCalledTimes(2));
    expect(await screen.findByText('Total Scans')).toBeInTheDocument();
  });

  describe('what the figures say', () => {
    beforeEach(() => {
      vi.mocked(analyticsService.getOverallMetrics).mockReset();
    });

    const show = () =>
      render(
        <MemoryRouter>
          <AnalyticsDashboardPage />
        </MemoryRouter>
      );

    it('names a failure in words, not by its stored code', async () => {
      vi.mocked(analyticsService.getOverallMetrics).mockResolvedValue({
        ...metrics,
        errorBreakdown: { not_open_yet: 3, something_new: 1 },
      });
      show();

      expect(await screen.findByText('Check-in was not open yet')).toBeInTheDocument();
      expect(screen.getByText('something_new')).toBeInTheDocument();
    });

    it.each([
      [45.5, '45.5s'],
      [125, '2m 5s'],
      [4199, '1h 10m'],
    ])('shows a wait of %d seconds as %s', async (seconds, shown) => {
      vi.mocked(analyticsService.getOverallMetrics).mockResolvedValue({ ...metrics, avgTimeToCheckIn: seconds });
      show();

      expect(await screen.findByText(shown)).toBeInTheDocument();
    });

    it('prints the count over each busy hour', async () => {
      vi.mocked(analyticsService.getOverallMetrics).mockResolvedValue({
        ...metrics,
        hourlyActivity: [
          { hour: 18, count: 77 },
          { hour: 19, count: 0 },
        ],
      });
      show();

      expect(await screen.findByLabelText('Activity by hour')).toHaveTextContent('77');
    });
  });

  describe('while loading', () => {
    beforeEach(() => {
      vi.mocked(analyticsService.getOverallMetrics).mockReset();
    });

    afterEach(() => {
      vi.useRealTimers();
    });

    it('draws the header and the metric cards before the figures arrive', () => {
      vi.mocked(analyticsService.getOverallMetrics).mockReturnValue(new Promise(() => {}));
      render(
        <MemoryRouter>
          <AnalyticsDashboardPage />
        </MemoryRouter>
      );

      expect(screen.getByRole('heading', { name: 'QR Code Analytics' })).toBeInTheDocument();
      expect(screen.getByText('Total Scans')).toBeInTheDocument();
      expect(screen.getByText('Avg Time to Check-In')).toBeInTheDocument();
    });

    // The refresh sets `loading` too, and used to swap the whole page for a
    // bare "Loading analytics..." every ten seconds.
    it('keeps the figures on screen through the ten-second refresh', async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
      vi.mocked(analyticsService.getOverallMetrics)
        .mockResolvedValueOnce({ ...metrics, totalScans: 42 })
        .mockReturnValue(new Promise(() => {}));
      render(
        <MemoryRouter>
          <AnalyticsDashboardPage />
        </MemoryRouter>
      );
      expect(await screen.findByText('42')).toBeInTheDocument();

      await act(async () => {
        await vi.advanceTimersByTimeAsync(10_000);
      });

      expect(analyticsService.getOverallMetrics).toHaveBeenCalledTimes(2);
      expect(screen.getByText('42')).toBeInTheDocument();
    });
  });

  // App review B16 pass 7: one failed ten-second refresh replaced figures
  // already on screen with the error page, and a slow refresh could land
  // after a newer one.
  describe('when a refresh fails or answers late', () => {
    beforeEach(() => {
      vi.mocked(analyticsService.getOverallMetrics).mockReset();
    });

    afterEach(() => {
      vi.useRealTimers();
    });

    it('keeps the figures and says the refresh failed', async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
      vi.mocked(analyticsService.getOverallMetrics)
        .mockResolvedValueOnce({ ...metrics, totalScans: 42 })
        .mockRejectedValueOnce(new Error('offline'));
      render(
        <MemoryRouter>
          <AnalyticsDashboardPage />
        </MemoryRouter>
      );
      expect(await screen.findByText('42')).toBeInTheDocument();

      await act(async () => {
        await vi.advanceTimersByTimeAsync(10_000);
      });

      expect(await screen.findByText(/could not be refreshed/)).toBeInTheDocument();
      expect(screen.getByText('42')).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Retry' })).not.toBeInTheDocument();
    });

    it('does not start a refresh while one is still in flight', async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
      vi.mocked(analyticsService.getOverallMetrics)
        .mockResolvedValueOnce({ ...metrics, totalScans: 42 })
        .mockReturnValue(new Promise(() => {}));
      render(
        <MemoryRouter>
          <AnalyticsDashboardPage />
        </MemoryRouter>
      );
      expect(await screen.findByText('42')).toBeInTheDocument();

      await act(async () => {
        await vi.advanceTimersByTimeAsync(30_000);
      });

      expect(analyticsService.getOverallMetrics).toHaveBeenCalledTimes(2);
    });
  });

  describe('scoped to one event', () => {
    const renderForEvent = () =>
      render(
        <MemoryRouter initialEntries={['/events/evt-1/analytics']}>
          <Routes>
            <Route path="/events/:id/analytics" element={<AnalyticsDashboardPage />} />
          </Routes>
        </MemoryRouter>
      );

    beforeEach(() => {
      vi.mocked(analyticsService.getEventMetrics).mockReset();
      vi.spyOn(eventService, 'getEvent').mockResolvedValue({ id: 'evt-1', title: 'Monthly Drill' } as Event);
    });

    afterEach(() => {
      vi.restoreAllMocks();
    });

    it('names the event in the trail rather than a placeholder', async () => {
      vi.mocked(analyticsService.getEventMetrics).mockResolvedValue(metrics);
      renderForEvent();

      const trail = await screen.findByRole('navigation', { name: 'Breadcrumb' });
      expect(await within(trail).findByRole('link', { name: 'Monthly Drill' })).toHaveAttribute(
        'href',
        '/events/evt-1'
      );
      expect(eventService.getEvent).toHaveBeenCalledWith('evt-1');
    });

    it('keeps the Events strip and trail when the figures cannot be loaded', async () => {
      vi.mocked(analyticsService.getEventMetrics).mockRejectedValue(new Error('offline'));
      renderForEvent();

      expect(await screen.findByRole('button', { name: 'Retry' })).toBeInTheDocument();
      expect(screen.getByRole('navigation', { name: 'Events sections' })).toBeInTheDocument();
      expect(screen.getByRole('heading', { level: 1, name: 'QR Code Analytics' })).toBeInTheDocument();
      // Nothing to export without figures.
      expect(screen.queryByRole('button', { name: 'Export Data' })).not.toBeInTheDocument();
    });
  });
});
