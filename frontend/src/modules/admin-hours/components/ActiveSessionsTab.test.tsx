/**
 * Active Sessions: what an officer reads before ending someone's session.
 *
 * AH2-49: a session left running past the department's midnight showed only
 * "Started 3:00 PM", which reads as this afternoon. AH2-50: End Session could
 * be confirmed a second time while the first request was in flight, and the
 * second answered with an error for a session that had just been ended.
 */

import { act, fireEvent, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderWithRouter } from '../../../test/utils';
import { formatTime } from '../../../utils/dateFormatting';
import type { AdminHoursActiveSessionAdmin } from '../types';
import ActiveSessionsTab from './ActiveSessionsTab';

const TZ = 'America/Chicago';

const { store, toastSuccess } = vi.hoisted(() => {
  const state: { current: Record<string, unknown> } = { current: {} };
  return { store: state, toastSuccess: vi.fn() };
});

vi.mock('react-hot-toast', () => ({ default: { success: toastSuccess, error: vi.fn() } }));
vi.mock('../store/adminHoursStore', () => ({
  useAdminHoursStore: (selector: (state: unknown) => unknown) => selector(store.current),
}));
vi.mock('../../../hooks/useTimezone', () => ({ useTimezone: () => TZ }));

const session = (overrides: Partial<AdminHoursActiveSessionAdmin> = {}): AdminHoursActiveSessionAdmin => ({
  id: 's-1',
  categoryId: 'cat-1',
  categoryName: 'Station Maintenance',
  categoryColor: null,
  userId: 'u-1',
  userName: 'Jordan Avery',
  clockInAt: '2026-10-15T15:00:00Z',
  elapsedMinutes: 180,
  maxSessionMinutes: null,
  description: null,
  ...overrides,
});

const forceClockOut = vi.fn();

const setSessions = (sessions: AdminHoursActiveSessionAdmin[]) => {
  store.current = {
    activeSessions: sessions,
    activeSessionsLoading: false,
    activeSessionsLoadFailed: false,
    fetchActiveSessions: vi.fn(),
    forceClockOut,
  };
};

beforeEach(() => {
  // 13:00 on 15 October in Chicago.
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-10-15T18:00:00Z'));
  toastSuccess.mockReset();
  forceClockOut.mockReset();
  setSessions([session()]);
});

afterEach(() => {
  vi.useRealTimers();
});

describe('Active Sessions start time', () => {
  it('shows only the time for a session started today', () => {
    renderWithRouter(<ActiveSessionsTab />);
    expect(screen.getByText(`Started ${formatTime('2026-10-15T15:00:00Z', TZ)}`)).toBeInTheDocument();
  });

  it('names the day for a session started before the department midnight', () => {
    // 22:30 on 14 October in Chicago: the previous day there, though not in UTC.
    setSessions([session({ clockInAt: '2026-10-15T03:30:00Z', elapsedMinutes: 870 })]);
    renderWithRouter(<ActiveSessionsTab />);
    expect(screen.getByText(/^Started Oct 14, 10:30\sPM$/)).toBeInTheDocument();
  });
});

describe('End Session', () => {
  it('cannot be started again while the first one is still running', async () => {
    let finish: () => void = () => undefined;
    forceClockOut.mockReturnValue(
      new Promise<void>((resolve) => {
        finish = resolve;
      })
    );
    renderWithRouter(<ActiveSessionsTab />);

    const end = screen.getByRole('button', { name: "End Jordan Avery's Station Maintenance session" });
    fireEvent.click(end);
    fireEvent.click(await screen.findByRole('button', { name: 'End session' }));
    await waitFor(() => expect(forceClockOut).toHaveBeenCalledTimes(1));

    expect(end).toBeDisabled();
    fireEvent.click(end);
    expect(screen.queryByRole('button', { name: 'End session' })).not.toBeInTheDocument();

    await act(async () => {
      finish();
      await Promise.resolve();
    });
    expect(forceClockOut).toHaveBeenCalledTimes(1);
    expect(toastSuccess).toHaveBeenCalledWith("Ended Jordan Avery's session");
  });
});
