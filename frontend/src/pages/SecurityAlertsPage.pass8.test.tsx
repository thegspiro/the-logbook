/**
 * App review B23 pass 8 — Security Alerts.
 *
 * A slower earlier load replaced the later one when the Show filter or the tab
 * changed quickly, a failed load had no retry beside it, and the list stopped
 * at the newest 200 alerts without saying so while the tile above it counted
 * more.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithRouter } from '../test/utils';
import type { SecurityAlertRecord as SecurityAlert } from '../services/securityAlertsService';

const mockGetAlerts = vi.fn();
const mockGetDownloadActivity = vi.fn();

vi.mock('../services/securityAlertsService', () => ({
  securityAlertsService: {
    getAlerts: (...args: unknown[]) => mockGetAlerts(...args) as unknown,
    acknowledgeAlert: vi.fn(),
    resolveAlert: vi.fn(),
    getDownloadActivity: (...args: unknown[]) => mockGetDownloadActivity(...args) as unknown,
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

vi.mock('react-hot-toast', () => ({
  default: { success: vi.fn(), error: vi.fn() },
}));

import SecurityAlertsPage from './SecurityAlertsPage';

const alert = (id: string, description: string): SecurityAlert => ({
  id,
  alert_type: 'brute_force',
  threat_level: 'high',
  timestamp: '2026-12-01T12:00:00Z',
  description,
  source_ip: '198.51.100.4',
  user_id: null,
  username: null,
  details: {},
  acknowledged: false,
  acknowledged_by: null,
  acknowledged_at: null,
  resolved: false,
  resolved_by: null,
  resolved_at: null,
  resolution_note: null,
  related_open: 1,
});

const counts = { open: 1, unacknowledged: 1, acknowledged: 0, resolved: 1 };

describe('SecurityAlertsPage (pass 8)', () => {
  beforeEach(() => {
    mockGetAlerts.mockReset();
    mockGetDownloadActivity.mockReset();
    mockGetAlerts.mockResolvedValue({ alerts: [alert('a-1', 'Open alert')], total: 1, counts });
    mockGetDownloadActivity.mockResolvedValue({ exports: [] });
  });

  it('keeps the later filter’s alerts when the earlier answer arrives last', async () => {
    let releaseOpen: (value: unknown) => void = () => undefined;
    mockGetAlerts
      .mockReturnValueOnce(
        new Promise((resolve) => {
          releaseOpen = resolve;
        })
      )
      .mockResolvedValueOnce({ alerts: [alert('r-1', 'Resolved alert')], total: 1, counts });
    const user = userEvent.setup();
    renderWithRouter(<SecurityAlertsPage />);

    await user.selectOptions(screen.getByLabelText('Show'), 'resolved');
    expect(await screen.findByText('Resolved alert')).toBeInTheDocument();

    await act(async () => {
      releaseOpen({ alerts: [alert('a-1', 'Open alert')], total: 1, counts });
      await Promise.resolve();
    });

    expect(screen.queryByText('Open alert')).not.toBeInTheDocument();
    expect(screen.getByText('Resolved alert')).toBeInTheDocument();
  });

  it('does not put the alerts load’s failure over the exports tab', async () => {
    let failAlerts: (err: Error) => void = () => undefined;
    mockGetAlerts.mockReturnValueOnce(
      new Promise((_resolve, reject) => {
        failAlerts = reject;
      })
    );
    const user = userEvent.setup();
    renderWithRouter(<SecurityAlertsPage />);

    await user.click(screen.getByRole('tab', { name: /Data exports/ }));
    expect(await screen.findByText('No exports recorded')).toBeInTheDocument();

    await act(async () => {
      failAlerts(new Error('503 unavailable'));
      await Promise.resolve();
    });

    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(screen.getByText('No exports recorded')).toBeInTheDocument();
  });

  it('offers Try again beside a failed load', async () => {
    mockGetAlerts.mockReset();
    mockGetAlerts.mockRejectedValueOnce(new Error('503 unavailable'));
    mockGetAlerts.mockResolvedValue({ alerts: [alert('a-1', 'Open alert')], total: 1, counts });
    const user = userEvent.setup();
    renderWithRouter(<SecurityAlertsPage />);

    const failure = await screen.findByRole('alert');
    await user.click(within(failure).getByRole('button', { name: 'Try again' }));

    expect(await screen.findByText('Open alert')).toBeInTheDocument();
  });

  it('says when the list shows fewer alerts than are in that state', async () => {
    mockGetAlerts.mockResolvedValue({
      alerts: [alert('a-1', 'Open alert')],
      total: 1,
      counts: { open: 240, unacknowledged: 240, acknowledged: 0, resolved: 0 },
    });
    renderWithRouter(<SecurityAlertsPage />);

    expect(await screen.findByText('Showing the newest 1 of 240 open alerts.')).toBeInTheDocument();
  });

  it('says nothing about a cap when every alert in that state is listed', async () => {
    renderWithRouter(<SecurityAlertsPage />);

    expect(await screen.findByText('Open alert')).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByText(/Showing the newest/)).not.toBeInTheDocument());
  });
});
