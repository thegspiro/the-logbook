/**
 * SEC2-28-7: security alerts had endpoints and no screen. This page lists
 * them, lets an `audit.export` holder acknowledge and resolve them, and shows
 * the export log — and must not offer actions a read-only auditor would be
 * refused, nor show "nothing waiting" over an endpoint that failed.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithRouter } from '../test/utils';
import type { SecurityAlertRecord as SecurityAlert } from '../services/securityAlertsService';

const mockGetAlerts = vi.fn();
const mockAcknowledge = vi.fn();
const mockResolve = vi.fn();
const mockGetDownloadActivity = vi.fn();

vi.mock('../services/securityAlertsService', () => ({
  securityAlertsService: {
    getAlerts: (...args: unknown[]) => mockGetAlerts(...args) as unknown,
    acknowledgeAlert: (...args: unknown[]) => mockAcknowledge(...args) as unknown,
    resolveAlert: (...args: unknown[]) => mockResolve(...args) as unknown,
    getDownloadActivity: (...args: unknown[]) => mockGetDownloadActivity(...args) as unknown,
  },
}));

const mockCheckPermission = vi.fn();
const mockAuthState: Record<string, unknown> = {
  checkPermission: (...args: unknown[]) => mockCheckPermission(...args) as unknown,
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

const alert = (overrides: Partial<SecurityAlert> = {}): SecurityAlert => ({
  id: 'alert-1',
  alert_type: 'brute_force',
  threat_level: 'high',
  timestamp: '2026-10-05T12:00:00Z',
  description: 'Brute force attack detected from 198.51.100.4',
  source_ip: '198.51.100.4',
  user_id: null,
  username: null,
  details: { failed_attempts: 10 },
  acknowledged: false,
  acknowledged_by: null,
  acknowledged_at: null,
  resolved: false,
  resolved_by: null,
  resolved_at: null,
  resolution_note: null,
  related_open: 1,
  ...overrides,
});

const counts = { open: 1, unacknowledged: 1, acknowledged: 0, resolved: 0 };

describe('SecurityAlertsPage', () => {
  beforeEach(() => {
    mockGetAlerts.mockReset();
    mockAcknowledge.mockReset();
    mockResolve.mockReset();
    mockGetDownloadActivity.mockReset();
    mockCheckPermission.mockReset();
    mockCheckPermission.mockReturnValue(true);
    mockGetAlerts.mockResolvedValue({ alerts: [alert()], total: 1, counts });
    mockAcknowledge.mockResolvedValue({ status: 'acknowledged', alert_id: 'alert-1' });
    mockResolve.mockResolvedValue({ status: 'resolved', alert_id: 'alert-1', resolved_count: 1 });
    mockGetDownloadActivity.mockResolvedValue({ exports: [] });
  });

  it('loads open alerts and shows what was detected', async () => {
    renderWithRouter(<SecurityAlertsPage />);
    expect(await screen.findByText('Brute-force sign-in')).toBeInTheDocument();
    expect(screen.getByText('198.51.100.4')).toBeInTheDocument();
    expect(mockGetAlerts).toHaveBeenCalledWith({ state: 'open', limit: 200 });
  });

  it('names the member an account-targeted alert is about', async () => {
    mockGetAlerts.mockResolvedValue({
      alerts: [
        alert({
          description: "Brute force attack targeting one member's account",
          user_id: 'b2c4e6a8-0000-4000-8000-000000000001',
          username: 'jreyes',
        }),
      ],
      total: 1,
      counts,
    });
    renderWithRouter(<SecurityAlertsPage />);
    expect(await screen.findByText('jreyes')).toBeInTheDocument();
    expect(screen.getByText('Member:')).toBeInTheDocument();
    expect(screen.queryByText(/b2c4e6a8/)).not.toBeInTheDocument();
  });

  it('lists refused changes in words and leaves out the email bookkeeping', async () => {
    mockGetAlerts.mockResolvedValue({
      alerts: [
        alert({
          alert_type: 'privilege_escalation',
          details: {
            refused_changes: ['rank:chief', 'role:a'],
            notified_at: '2026-10-05T12:01:00.000000+00:00',
            notice_attempts: 1,
            notice_attempted_at: '2026-10-05T12:01:00.000000+00:00',
          },
        }),
      ],
      total: 1,
      counts,
    });
    renderWithRouter(<SecurityAlertsPage />);
    expect(await screen.findByText('rank:chief, role:a')).toBeInTheDocument();
    expect(screen.queryByText(/notice|notified/i)).not.toBeInTheDocument();
  });

  it('acknowledges an alert and reloads', async () => {
    const user = userEvent.setup();
    renderWithRouter(<SecurityAlertsPage />);
    await user.click(await screen.findByRole('button', { name: 'Acknowledge' }));
    expect(mockAcknowledge).toHaveBeenCalledWith('alert-1');
    await waitFor(() => expect(mockGetAlerts).toHaveBeenCalledTimes(2));
  });

  it('resolves with the note the officer typed', async () => {
    const user = userEvent.setup();
    renderWithRouter(<SecurityAlertsPage />);
    await user.click(await screen.findByRole('button', { name: 'Resolve' }));
    const dialog = await screen.findByRole('dialog');
    await user.type(within(dialog).getByLabelText(/What did you find/), 'Member mistyped; confirmed by phone.');
    await user.click(within(dialog).getByRole('button', { name: 'Resolve alert' }));
    expect(mockResolve).toHaveBeenCalledWith('alert-1', 'Member mistyped; confirmed by phone.', false);
  });

  it('resolves a whole incident at once', async () => {
    const user = userEvent.setup();
    mockGetAlerts.mockResolvedValue({ alerts: [alert({ related_open: 20 })], total: 1, counts });
    mockResolve.mockResolvedValue({ status: 'resolved', alert_id: 'alert-1', resolved_count: 20 });
    renderWithRouter(<SecurityAlertsPage />);
    await user.click(await screen.findByRole('button', { name: 'Resolve all 20 from this incident' }));
    const dialog = await screen.findByRole('dialog');
    expect(dialog).toHaveTextContent('This resolves 20 open alerts');
    await user.click(within(dialog).getByRole('button', { name: 'Resolve all' }));
    expect(mockResolve).toHaveBeenCalledWith('alert-1', '', true);
  });

  it('offers the group action only when there is a group', async () => {
    renderWithRouter(<SecurityAlertsPage />);
    await screen.findByRole('button', { name: 'Resolve' });
    expect(screen.queryByRole('button', { name: /from this incident/ })).not.toBeInTheDocument();
  });

  it('shows a hijack alert once per address, with how often it was seen', async () => {
    mockGetAlerts.mockResolvedValue({
      alerts: [
        alert({
          alert_type: 'session_hijack',
          source_ip: '192.0.2.10',
          details: {
            session_id: 'sess-1',
            previous_ip: '203.0.113.7',
            current_ip: '192.0.2.10',
            sign_in_browser: 'Safari on iOS (mobile)',
            current_browser: 'Chrome on Windows (desktop)',
            reasons: ['different_browser'],
            incident_key: 'abc123',
            occurrences: 20,
            last_seen_at: '2026-10-05T12:05:00+00:00',
          },
        }),
      ],
      total: 1,
      counts,
    });
    renderWithRouter(<SecurityAlertsPage />);
    expect(await screen.findByText('Address in question:')).toBeInTheDocument();
    // The same address used to be listed twice under two names.
    expect(screen.getAllByText('192.0.2.10')).toHaveLength(1);
    expect(screen.getByText('Earlier address:')).toBeInTheDocument();
    expect(screen.getByText('203.0.113.7')).toBeInTheDocument();
    expect(screen.getByText(/^20 times, last on /)).toBeInTheDocument();
    expect(screen.getByText('Browser at the other address:')).toBeInTheDocument();
    expect(screen.queryByText(/abc123/)).not.toBeInTheDocument();
  });

  it('offers no actions to a read-only auditor', async () => {
    mockCheckPermission.mockImplementation((perm: string) => perm !== 'audit.export');
    renderWithRouter(<SecurityAlertsPage />);
    expect(await screen.findByText('Brute-force sign-in')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Acknowledge' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Resolve' })).not.toBeInTheDocument();
  });

  it('shows who resolved an alert and why', async () => {
    mockGetAlerts.mockResolvedValue({
      alerts: [
        alert({
          acknowledged: true,
          acknowledged_by: 'chief',
          resolved: true,
          resolved_by: 'chief',
          resolved_at: '2026-10-05T13:00:00Z',
          resolution_note: 'Pen-test window',
        }),
      ],
      total: 1,
      counts: { ...counts, open: 0, unacknowledged: 0, resolved: 1 },
    });
    renderWithRouter(<SecurityAlertsPage />);
    expect(await screen.findByText(/Resolved by chief.*Pen-test window/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Resolve' })).not.toBeInTheDocument();
  });

  it('reports a malformed response instead of an empty list', async () => {
    mockGetAlerts.mockResolvedValue('<html>captive portal</html>');
    renderWithRouter(<SecurityAlertsPage />);
    expect(await screen.findByRole('alert')).toHaveTextContent(/unexpected response/);
    expect(screen.queryByText('Nothing waiting')).not.toBeInTheDocument();
  });

  // The count tiles read 0 over a failed load, which says "nothing open" as
  // plainly as an empty list would.
  const statValue = (label: string) =>
    within(screen.getByRole('list', { name: 'Security Alerts figures' })).getByText(label, {
      exact: true,
      selector: 'li',
    }).lastElementChild?.textContent;

  it('shows a dash, not 0, in the counts when the alerts never loaded', async () => {
    mockGetAlerts.mockRejectedValue(new Error('Gateway timeout'));
    renderWithRouter(<SecurityAlertsPage />);

    expect(await screen.findByRole('alert')).toHaveTextContent(/Gateway timeout/);
    expect(statValue('Open')).toBe('—');
    expect(statValue('Resolved')).toBe('—');
  });

  it('shows a dash, not the stale count, once a reload fails', async () => {
    const user = userEvent.setup();
    renderWithRouter(<SecurityAlertsPage />);
    await screen.findByText('Brute-force sign-in');
    expect(statValue('Open')).toBe('1');

    mockGetAlerts.mockRejectedValue(new Error('Gateway timeout'));
    await user.click(screen.getByRole('button', { name: 'Refresh security alerts' }));

    expect(await screen.findByRole('alert')).toHaveTextContent(/Gateway timeout/);
    expect(statValue('Open')).toBe('—');
  });

  it('lists recorded exports on the second tab', async () => {
    const user = userEvent.setup();
    mockGetDownloadActivity.mockResolvedValue({
      exports: [
        {
          id: 7,
          timestamp: '2026-10-05T12:30:00Z',
          user_id: 'u1',
          username: 'quartermaster',
          ip_address: '203.0.113.5',
          endpoint: '/api/v1/inventory/items/export',
          method: 'GET',
          bytes: 2048,
        },
      ],
    });
    renderWithRouter(<SecurityAlertsPage />);
    await screen.findByText('Brute-force sign-in');
    await user.click(screen.getByRole('tab', { name: /Data exports/ }));
    expect(await screen.findByText('quartermaster')).toBeInTheDocument();
    expect(screen.getByText('GET /api/v1/inventory/items/export')).toBeInTheDocument();
    expect(screen.getByText('2 KB')).toBeInTheDocument();
    expect(mockGetDownloadActivity).toHaveBeenCalledWith(100);
  });
});
