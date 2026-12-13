/**
 * The Audit Log page attributed every event to "system" because the API
 * never filled `username` (W50-45). It now resolves the actor server-side and
 * sends null only when there was no acting user; the page must show the name
 * it is given and say "system" only for that null.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithRouter } from '../test/utils';

const mockList = vi.fn();
const mockGetStats = vi.fn();

vi.mock('../services/api', () => ({
  auditLogService: {
    list: (...args: unknown[]) => mockList(...args) as unknown,
    getStats: (...args: unknown[]) => mockGetStats(...args) as unknown,
  },
}));

vi.mock('../hooks/useTimezone', () => ({ useTimezone: () => 'UTC' }));

import AuditLogPage from './AuditLogPage';

const entry = (id: number, event_type: string, user_id: string | null, username: string | null) => ({
  id,
  timestamp: '2026-09-30T07:07:00Z',
  event_type,
  event_category: 'election',
  severity: 'info',
  user_id,
  username,
  ip_address: null,
  event_data: {},
});

describe('AuditLogPage actor column (W50-45)', () => {
  beforeEach(() => {
    mockList.mockReset();
    mockGetStats.mockReset();
    mockGetStats.mockResolvedValue({ total: 2, by_severity: {}, by_category: {} });
    mockList.mockResolvedValue({
      logs: [entry(1, 'vote_cast', 'u1', 'jordan.avery'), entry(2, 'election_closed', null, null)],
      total: 2,
      skip: 0,
      limit: 25,
    });
  });

  it('shows the actor on a row with a username and "system" only on a row without one', async () => {
    renderWithRouter(<AuditLogPage />);
    // The card and table layouts both render every row, so each actor string
    // appears once per layout; the counts match only when the named row is
    // never shown as "system" and the actor-less row always is.
    const names = await screen.findAllByText(/jordan\.avery/);
    expect(names).not.toHaveLength(0);
    const systems = screen.getAllByText(/\bsystem\b/);
    expect(systems).toHaveLength(names.length);
    for (const el of systems) expect(el).not.toHaveTextContent('jordan.avery');
  });
});

describe('AuditLogPage actor of a sign-in with no matching account', () => {
  // A refused sign-in is audited with the matched member, or with none when
  // the name matched no account. That null meant "system", as if the server
  // had tried to sign in.
  beforeEach(() => {
    mockList.mockReset();
    mockGetStats.mockReset();
    mockGetStats.mockResolvedValue({ total: 1, by_severity: {}, by_category: {} });
    mockList.mockResolvedValue({
      logs: [{ ...entry(1, 'login_failed', null, null), event_category: 'authentication' }],
      total: 1,
      skip: 0,
      limit: 25,
    });
  });

  it('names an unknown account instead of the system', async () => {
    renderWithRouter(<AuditLogPage />);

    const labels = await screen.findAllByText(/no matching account/);
    expect(labels).not.toHaveLength(0);
    expect(screen.queryByText(/\bsystem\b/)).not.toBeInTheDocument();
  });
});

describe('AuditLogPage load failure', () => {
  beforeEach(() => {
    mockList.mockReset();
    mockGetStats.mockReset();
    mockGetStats.mockResolvedValue({ total: 1, by_severity: {}, by_category: {} });
    mockList.mockResolvedValue({ logs: [entry(1, 'vote_cast', 'u1', 'jordan.avery')], total: 1, skip: 0, limit: 25 });
  });

  it('announces a failed load and offers a retry beside it', async () => {
    mockList.mockRejectedValueOnce(new Error('Gateway timeout'));
    const user = userEvent.setup();
    renderWithRouter(<AuditLogPage />);

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('Gateway timeout');
    expect(mockList).toHaveBeenCalledTimes(1);

    await user.click(within(alert).getByRole('button', { name: 'Try again' }));

    expect((await screen.findAllByText(/jordan\.avery/)).length).toBeGreaterThan(0);
    expect(mockList).toHaveBeenCalledTimes(2);
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });
});
