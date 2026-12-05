/**
 * App review B23 pass 8: a filter change starts a second load while the first
 * is in flight, and a slower earlier answer replaced the filtered log — an
 * administrator filtering to Critical was shown the unfiltered entries under
 * the Critical filter.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, screen } from '@testing-library/react';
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

const page = (eventType: string, severity: 'info' | 'critical') => ({
  logs: [
    {
      id: eventType.length,
      timestamp: '2026-12-01T10:00:00Z',
      event_type: eventType,
      event_category: 'security',
      severity,
      user_id: 'u1',
      username: 'riley.owner',
      ip_address: '203.0.113.9',
      event_data: {},
    },
  ],
  total: 1,
  skip: 0,
  limit: 25,
});

describe('AuditLogPage across quick filter changes (pass 8)', () => {
  beforeEach(() => {
    mockList.mockReset();
    mockGetStats.mockReset();
    mockGetStats.mockResolvedValue({ total: 2, by_severity: {}, by_category: { security: 2 } });
  });

  it('keeps the later filter’s entries when the earlier answer arrives last', async () => {
    let releaseUnfiltered: (value: ReturnType<typeof page>) => void = () => undefined;
    mockList
      .mockReturnValueOnce(
        new Promise((resolve) => {
          releaseUnfiltered = resolve;
        })
      )
      .mockResolvedValueOnce(page('account_locked_critical', 'critical'));
    const user = userEvent.setup();
    renderWithRouter(<AuditLogPage />);

    await user.selectOptions(screen.getByLabelText('Filter by severity'), 'critical');
    expect((await screen.findAllByText('account_locked_critical')).length).toBeGreaterThan(0);

    expect(mockList).toHaveBeenCalledTimes(2);
    await act(async () => {
      releaseUnfiltered(page('page_viewed', 'info'));
      await Promise.resolve();
    });

    expect(screen.queryAllByText('page_viewed')).toHaveLength(0);
    expect(screen.getAllByText('account_locked_critical').length).toBeGreaterThan(0);
  });
});
