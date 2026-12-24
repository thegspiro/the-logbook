/**
 * Access Logs tab — app review B26 pass 6, PP2-4.
 *
 * Every filter change swapped the whole tab for a spinner while it refetched,
 * so the IP box lost focus after each character, and the tab fetched twice
 * per change. "Not Flagged" (false) was coerced to "All" by `|| undefined`.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

const mockGetAccessLogs = vi.fn();

vi.mock('../services/publicPortalApi', () => ({
  getAccessLogs: (...a: unknown[]) => mockGetAccessLogs(...a) as unknown,
}));
vi.mock('react-hot-toast', () => ({
  toast: { error: vi.fn(), success: vi.fn() },
}));

import { AccessLogsTab } from './AccessLogsTab';

describe('AccessLogsTab filters', () => {
  beforeEach(() => {
    mockGetAccessLogs.mockReset();
    mockGetAccessLogs.mockResolvedValue([]);
  });

  it('keeps the IP box focused, and fetches once, per character typed', async () => {
    const user = userEvent.setup();
    render(<AccessLogsTab />);
    const ip = await screen.findByLabelText('IP Address');
    await waitFor(() => expect(mockGetAccessLogs).toHaveBeenCalledTimes(1));

    await user.type(ip, '10');

    expect(screen.getByLabelText('IP Address')).toHaveFocus();
    expect(screen.getByLabelText('IP Address')).toHaveValue('10');
    await waitFor(() => expect(mockGetAccessLogs).toHaveBeenCalledTimes(3));
    expect(mockGetAccessLogs).toHaveBeenLastCalledWith(expect.objectContaining({ ip_address: '10' }));
  });

  it('can filter to requests that were not flagged', async () => {
    const user = userEvent.setup();
    render(<AccessLogsTab />);
    const flagged = await screen.findByLabelText('Suspicious Activity');

    await user.selectOptions(flagged, 'false');

    expect(screen.getByLabelText('Suspicious Activity')).toHaveValue('false');
    await waitFor(() =>
      expect(mockGetAccessLogs).toHaveBeenLastCalledWith(expect.objectContaining({ flagged_suspicious: false }))
    );
  });

  it('shows a request answered in under a millisecond as 0ms, not as unknown', async () => {
    mockGetAccessLogs.mockResolvedValue([
      {
        id: 'log-1',
        ip_address: '192.0.2.1',
        endpoint: '/api/public/v1/organization/info',
        method: 'GET',
        status_code: 200,
        response_time_ms: 0,
        flagged_suspicious: false,
        timestamp: '2026-10-01T12:00:00Z',
      },
    ]);
    render(<AccessLogsTab />);

    expect(await screen.findByText('0ms')).toBeInTheDocument();
  });
});
