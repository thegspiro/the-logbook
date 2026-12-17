/**
 * The open grants a request form may charge. A failed read is reported, not
 * passed off as "the department has no open grant", and can be retried.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, renderHook, waitFor } from '@testing-library/react';

const list = vi.fn();
vi.mock('../services/api', () => ({
  grantLinesService: { list: (...args: unknown[]) => list(...args) as unknown },
}));

import { useGrantLineOptions } from './useGrantLineOptions';

const GRANTS = [{ grantId: 'g-afg', grantTitle: 'AFG 2026', lines: [] }];

beforeEach(() => {
  list.mockReset();
});

describe('useGrantLineOptions', () => {
  it('returns the open grants', async () => {
    list.mockResolvedValue(GRANTS);
    const { result } = renderHook(() => useGrantLineOptions());

    await waitFor(() => expect(result.current.grants).toEqual(GRANTS));
    expect(result.current.loadFailed).toBe(false);
  });

  it('reports a failed read, and a retry that succeeds clears it', async () => {
    list.mockRejectedValueOnce(new Error('Network Error')).mockResolvedValueOnce(GRANTS);
    const { result } = renderHook(() => useGrantLineOptions());

    await waitFor(() => expect(result.current.loadFailed).toBe(true));
    expect(result.current.grants).toEqual([]);

    act(() => result.current.retry());

    await waitFor(() => expect(result.current.grants).toEqual(GRANTS));
    expect(result.current.loadFailed).toBe(false);
    expect(list).toHaveBeenCalledTimes(2);
  });
});
