import { afterEach, describe, expect, it, vi } from 'vitest';
import { withRefreshLock } from './refreshLock';

const setLocks = (locks: unknown) => Object.defineProperty(navigator, 'locks', { value: locks, configurable: true });

/** One lock shared by every caller, as the browser shares it between tabs. */
const sharedLocks = () => {
  let tail: Promise<unknown> = Promise.resolve();
  return {
    request: (_name: string, _options: unknown, fn: () => Promise<unknown>) => {
      const run = tail.then(fn);
      tail = run.catch(() => undefined);
      return run;
    },
  };
};

describe('withRefreshLock', () => {
  afterEach(() => {
    Reflect.deleteProperty(navigator, 'locks');
  });

  it('lets one renewal finish before the next one starts', async () => {
    setLocks(sharedLocks());
    let finishFirst: () => void = () => undefined;
    const second = vi.fn(() => Promise.resolve());

    const a = withRefreshLock(() => new Promise<void>((resolve) => (finishFirst = resolve)));
    const b = withRefreshLock(second);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(second).not.toHaveBeenCalled();

    finishFirst();
    await Promise.all([a, b]);
    expect(second).toHaveBeenCalledTimes(1);
  });

  it('runs at once in a browser without locks', async () => {
    setLocks(undefined);
    await expect(withRefreshLock(() => Promise.resolve('renewed'))).resolves.toBe('renewed');
  });

  it('goes ahead when the wait for another tab runs out', async () => {
    setLocks({ request: () => Promise.reject(new DOMException('timed out', 'TimeoutError')) });
    await expect(withRefreshLock(() => Promise.resolve('renewed'))).resolves.toBe('renewed');
  });

  it('passes on a refused renewal without asking twice', async () => {
    setLocks(sharedLocks());
    const refused = vi.fn(() => Promise.reject(new Error('401')));
    await expect(withRefreshLock(refused)).rejects.toThrow('401');
    expect(refused).toHaveBeenCalledTimes(1);
  });
});
