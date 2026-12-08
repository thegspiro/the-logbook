/**
 * App review B23 pass 8 — Error Monitor.
 *
 * The list shows the newest 100 errors under a total that can be far larger,
 * and said nothing about it; a filter change raced the 10-second refresh, so a
 * slower earlier answer could replace the filtered list; and a failed load was
 * not announced.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithRouter } from '../test/utils';
import type { ErrorLog } from '../services/errorTracking';

const mockGetErrors = vi.fn();
const mockGetErrorStats = vi.fn();
const mockGetErrorCodes = vi.fn();

vi.mock('../services/errorTracking', () => ({
  errorTracker: {
    getErrors: (...args: unknown[]) => mockGetErrors(...args) as unknown,
    getErrorStats: (...args: unknown[]) => mockGetErrorStats(...args) as unknown,
    exportErrors: vi.fn(),
    clearErrors: vi.fn(),
  },
}));

vi.mock('../services/api', () => ({
  errorLogsService: {
    getErrorCodes: (...args: unknown[]) => mockGetErrorCodes(...args) as unknown,
  },
}));

const mockAuthState: Record<string, unknown> = {
  checkPermission: () => true,
};
vi.mock('../stores/authStore', () => ({
  useAuthStore: vi.fn((selector?: (state: Record<string, unknown>) => unknown) =>
    selector ? selector(mockAuthState) : mockAuthState
  ),
}));

vi.mock('../hooks/useTimezone', () => ({ useTimezone: () => 'UTC' }));

import ErrorMonitoringPage from './ErrorMonitoringPage';

const makeError = (id: string, errorType: string, errorMessage: string): ErrorLog => ({
  id,
  timestamp: new Date('2026-12-01T12:00:00Z'),
  errorType,
  errorMessage,
  userMessage: errorMessage,
  troubleshootingSteps: [],
  context: {},
});

const hundred = (errorType: string) =>
  Array.from({ length: 100 }, (_, i) => makeError(`e-${i}`, errorType, `Failure number ${i}`));

describe('ErrorMonitoringPage (pass 8)', () => {
  beforeEach(() => {
    mockGetErrors.mockReset();
    mockGetErrorStats.mockReset();
    mockGetErrorCodes.mockReset();
    mockGetErrorCodes.mockResolvedValue([]);
    mockGetErrors.mockResolvedValue([]);
    mockGetErrorStats.mockResolvedValue({ total: 0, byType: {}, recentErrors: [] });
  });

  it('says the list shows the newest 100 of a larger total', async () => {
    mockGetErrors.mockResolvedValue(hundred('API_SERVER_ERROR'));
    mockGetErrorStats.mockResolvedValue({ total: 340, byType: { API_SERVER_ERROR: 340 }, recentErrors: [] });
    renderWithRouter(<ErrorMonitoringPage />);

    expect(await screen.findByText('Showing the newest 100 of 340 errors.')).toBeInTheDocument();
  });

  it('measures a filtered list against that type’s count, not the overall total', async () => {
    mockGetErrors.mockResolvedValue(hundred('NETWORK_ERROR'));
    mockGetErrorStats.mockResolvedValue({
      total: 900,
      byType: { NETWORK_ERROR: 150, API_SERVER_ERROR: 750 },
      recentErrors: [],
    });
    const user = userEvent.setup();
    renderWithRouter(<ErrorMonitoringPage />);

    await user.selectOptions(await screen.findByLabelText('Filter:'), 'NETWORK_ERROR');

    expect(await screen.findByText('Showing the newest 100 of 150 errors.')).toBeInTheDocument();
  });

  it('says nothing about a cap when the whole log is listed', async () => {
    mockGetErrors.mockResolvedValue([makeError('e-1', 'API_SERVER_ERROR', 'Only failure')]);
    mockGetErrorStats.mockResolvedValue({ total: 1, byType: { API_SERVER_ERROR: 1 }, recentErrors: [] });
    renderWithRouter(<ErrorMonitoringPage />);

    expect(await screen.findByText('Only failure')).toBeInTheDocument();
    expect(screen.queryByText(/Showing the newest/)).not.toBeInTheDocument();
  });

  it('keeps the filtered list when an earlier unfiltered answer arrives last', async () => {
    const stats = { total: 2, byType: { API_SERVER_ERROR: 1, NETWORK_ERROR: 1 }, recentErrors: [] };
    mockGetErrorStats.mockResolvedValue(stats);
    let releaseUnfiltered: (rows: ErrorLog[]) => void = () => undefined;
    mockGetErrors
      .mockResolvedValueOnce([makeError('e-1', 'API_SERVER_ERROR', 'Server failure')])
      .mockReturnValueOnce(
        new Promise<ErrorLog[]>((resolve) => {
          releaseUnfiltered = resolve;
        })
      )
      .mockResolvedValueOnce([makeError('e-2', 'NETWORK_ERROR', 'Network failure')]);
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
      renderWithRouter(<ErrorMonitoringPage />);

      expect(await screen.findByText('Server failure')).toBeInTheDocument();
      // The 10-second refresh starts an unfiltered load, and the admin picks a
      // type while it is still in flight.
      await vi.advanceTimersByTimeAsync(10_000);
      await waitFor(() => expect(mockGetErrors).toHaveBeenCalledTimes(2));
      await user.selectOptions(screen.getByLabelText('Filter:'), 'NETWORK_ERROR');
      expect(await screen.findByText('Network failure')).toBeInTheDocument();

      await act(async () => {
        releaseUnfiltered([makeError('e-1', 'API_SERVER_ERROR', 'Server failure')]);
        await vi.advanceTimersByTimeAsync(0);
      });

      expect(screen.queryByText('Server failure')).not.toBeInTheDocument();
      expect(screen.getByText('Network failure')).toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });

  it('announces a failed load', async () => {
    mockGetErrors.mockRejectedValue(new Error('503 unavailable'));
    renderWithRouter(<ErrorMonitoringPage />);

    const failure = await screen.findByRole('alert');
    expect(failure).toHaveTextContent('Could not load error data.');
    await waitFor(() => expect(mockGetErrors).toHaveBeenCalled());
  });
});
