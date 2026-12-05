import { describe, it, expect } from 'vitest';
import { act, renderHook, waitFor } from '@testing-library/react';
import useLoadData from './useLoadData';

const deferred = <T>() => {
  let resolve: (value: T) => void = () => undefined;
  const promise = new Promise<T>((r) => {
    resolve = r;
  });
  return { promise, resolve };
};

describe('useLoadData', () => {
  it('reports a failed load rather than leaving the initial value to read as empty', async () => {
    const load = () => Promise.reject(new Error('Server error'));
    const { result } = renderHook(() => useLoadData(load, [] as string[]));

    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.error).toBe(true);
    expect(result.current.data).toEqual([]);
  });

  it('clears the failure once a reload succeeds', async () => {
    let fail = true;
    const load = () => (fail ? Promise.reject(new Error('Server error')) : Promise.resolve(['a']));
    const { result } = renderHook(() => useLoadData(load, [] as string[]));
    await waitFor(() => expect(result.current.error).toBe(true));

    fail = false;
    act(() => result.current.reload());

    await waitFor(() => expect(result.current.data).toEqual(['a']));
    expect(result.current.error).toBe(false);
  });

  it('keeps the newest answer when an older load settles last', async () => {
    const first = deferred<string[]>();
    const second = deferred<string[]>();
    const answers = [first.promise, second.promise];
    let call = 0;
    const load = () => answers[call++] ?? Promise.resolve([]);
    const { result } = renderHook(() => useLoadData(load, [] as string[]));

    act(() => result.current.reload());
    await act(async () => {
      second.resolve(['new']);
      await second.promise;
    });
    await act(async () => {
      first.resolve(['old']);
      await first.promise;
    });

    expect(result.current.data).toEqual(['new']);
    expect(result.current.loading).toBe(false);
  });
});
