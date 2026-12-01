import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook } from '@testing-library/react';

const mockGetMyUnreadCount = vi.fn();

vi.mock('../services/api', () => ({
  notificationsService: { getMyUnreadCount: (...args: unknown[]) => mockGetMyUnreadCount(...args) as unknown },
}));
vi.mock('./useEnabledModules', () => ({
  useEnabledModules: () => ({ isModuleOn: () => true, isLoading: false }),
}));

import { useNotificationCountStore, useNotificationPoller } from './useNotificationCount';
import { BACKGROUND_REQUEST_CONFIG } from '../utils/backgroundRequest';

beforeEach(() => {
  vi.clearAllMocks();
  mockGetMyUnreadCount.mockReset();
  mockGetMyUnreadCount.mockResolvedValue({ unread_count: 3 });
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe('useNotificationPoller', () => {
  it('polls as a background request, so an open tab does not keep the session alive', async () => {
    renderHook(() => useNotificationPoller());
    await vi.advanceTimersByTimeAsync(60_000 + 100);

    expect(mockGetMyUnreadCount).toHaveBeenCalled();
    for (const call of mockGetMyUnreadCount.mock.calls) {
      expect(call[0]).toBe(BACKGROUND_REQUEST_CONFIG);
    }
  });

  it('drops a poll that was in flight when the session ended', async () => {
    // Sign-out clears the badge; the departing member's poll answering
    // afterwards must not put their count back for the next member to see.
    let answer: (v: { unread_count: number }) => void = () => undefined;
    mockGetMyUnreadCount.mockImplementationOnce(() => new Promise((resolve) => (answer = resolve)));
    useNotificationCountStore.getState().clear();

    renderHook(() => useNotificationPoller());
    useNotificationCountStore.getState().clear();
    answer({ unread_count: 7 });
    await vi.advanceTimersByTimeAsync(0);

    expect(useNotificationCountStore.getState().unreadCount).toBe(0);
  });
});
