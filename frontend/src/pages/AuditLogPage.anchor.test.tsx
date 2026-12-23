/**
 * SEC2-12: reading the audit log adds a row to the top of it, so page 2 used to
 * repeat the last row of page 1. Pages are read behind the first load's anchor.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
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

const lastRequest = () => mockList.mock.lastCall?.[0] as { skip: number; up_to_id?: number; severity?: string };

describe('AuditLogPage paging (SEC2-12)', () => {
  beforeEach(() => {
    mockList.mockReset();
    mockGetStats.mockReset();
    mockGetStats.mockResolvedValue({ total: 60, by_severity: {}, by_category: {} });
    let newest = 900;
    mockList.mockImplementation((filters: { up_to_id?: number }) =>
      Promise.resolve({
        logs: [
          {
            id: 7,
            timestamp: '2026-10-16T00:30:00Z',
            event_type: 'login',
            event_category: 'authentication',
            severity: 'info',
            user_id: 'u1',
            username: 'riley',
            ip_address: null,
            event_data: {},
          },
        ],
        total: 60,
        skip: 0,
        limit: 25,
        // Each read adds a row, as the server does.
        anchor_id: filters.up_to_id ?? newest++,
      })
    );
  });

  it('reads later pages behind the first load, and starts again on Refresh or a new filter', async () => {
    const user = userEvent.setup();
    renderWithRouter(<AuditLogPage />);
    await screen.findByRole('table');
    expect(lastRequest().up_to_id).toBeUndefined();

    await user.click(screen.getByRole('button', { name: 'Next page' }));
    await waitFor(() => expect(lastRequest().skip).toBeGreaterThan(0));
    expect(lastRequest().up_to_id).toBe(900);

    await user.click(screen.getByRole('button', { name: 'Refresh audit log' }));
    await waitFor(() => expect(mockList).toHaveBeenCalledTimes(3));
    expect(lastRequest().up_to_id).toBeUndefined();

    await user.selectOptions(screen.getByLabelText('Filter by severity'), 'critical');
    await waitFor(() => expect(lastRequest().severity).toBe('critical'));
    expect(lastRequest().up_to_id).toBeUndefined();
  });
});
