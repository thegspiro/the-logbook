import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import type { Assignment } from '../../types/scheduling';

vi.mock('../../hooks/useTimezone', () => ({ useTimezone: () => 'America/New_York' }));
vi.mock('../../modules/scheduling/services/shiftSettingsApi', () => ({
  ensureShiftSettingsLoaded: () => Promise.resolve({}),
  getCachedShiftSettings: () => ({ customPositions: [] }),
}));

import { PastShiftsHistory } from './PastShiftsHistory';

describe('PastShiftsHistory', () => {
  it('names a missed shift in words, not by its stored code', () => {
    const missed = {
      id: 'a1',
      shift_id: 's1',
      user_id: 'u1',
      position: 'firefighter',
      status: 'no_show',
      shift: {
        id: 's1',
        shift_date: '2025-03-01',
        start_time: '2025-03-01T12:00:00Z',
        end_time: '2025-03-02T12:00:00Z',
      },
    } as unknown as Assignment;
    render(<PastShiftsHistory past={[missed]} attendanceByShift={new Map()} creditHistory={[]} />);
    expect(screen.getAllByText('no show')).toHaveLength(2);
    expect(screen.queryByText('no_show')).not.toBeInTheDocument();
  });
});
