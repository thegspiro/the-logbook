import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, waitFor } from '@testing-library/react';

const getStatus = vi.fn();
vi.mock('../services/hoursBoardService', () => ({
  hoursBoardService: { getStatus: (...args: unknown[]) => getStatus(...args) as unknown },
}));

import { useHoursBoardNav, useHoursBoardNavStore } from './useHoursBoardNav';

describe('useHoursBoardNav', () => {
  beforeEach(() => {
    getStatus.mockReset();
    useHoursBoardNavStore.setState({ userId: null, enabled: false, loading: false });
  });

  it('offers the board when the department has it on', async () => {
    getStatus.mockResolvedValue({ enabled: true });
    const { result } = renderHook(() => useHoursBoardNav('user-1'));
    await waitFor(() => expect(result.current).toBe(true));
  });

  it('does not offer it when it is off', async () => {
    getStatus.mockResolvedValue({ enabled: false });
    const { result } = renderHook(() => useHoursBoardNav('user-1'));
    await waitFor(() => expect(useHoursBoardNavStore.getState().userId).toBe('user-1'));
    expect(result.current).toBe(false);
  });

  it('does not offer it when the answer could not be had', async () => {
    getStatus.mockRejectedValue(new Error('offline'));
    const { result } = renderHook(() => useHoursBoardNav('user-1'));
    await waitFor(() => expect(useHoursBoardNavStore.getState().userId).toBe('user-1'));
    expect(result.current).toBe(false);
  });

  it('takes a forced refresh made while an earlier request is still out', async () => {
    let answerFirst: (value: { enabled: boolean }) => void = () => undefined;
    getStatus.mockReturnValueOnce(
      new Promise((resolve) => {
        answerFirst = resolve;
      })
    );
    getStatus.mockResolvedValueOnce({ enabled: true });
    const store = useHoursBoardNavStore.getState();

    const first = store.load('user-1');
    await store.load('user-1', true);
    answerFirst({ enabled: false });
    await first;

    expect(getStatus).toHaveBeenCalledTimes(2);
    expect(useHoursBoardNavStore.getState()).toMatchObject({ userId: 'user-1', enabled: true, loading: false });
  });

  it('asks nothing before anyone is signed in', () => {
    const { result } = renderHook(() => useHoursBoardNav(null));
    expect(result.current).toBe(false);
    expect(getStatus).not.toHaveBeenCalled();
  });
});
