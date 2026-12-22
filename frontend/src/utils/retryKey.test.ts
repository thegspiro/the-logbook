/**
 * Owner decision INV2-13: a stock change sent twice because its answer was
 * lost is made once. The server matches on the key, so what matters here is
 * when a second send carries the first one's key and when it does not.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createMockApiError } from '../test/utils';
import { withRetryKey } from './retryKey';

const URL = '/inventory/items/i1/issue';
let change: { user_id: string; quantity: number };
let member = 0;

/** Send the change and hand back the key it went out under. */
const keyOf = async (outcome: () => Promise<unknown>, payload: object = change, url = URL) => {
  let sent = '';
  await withRetryKey(url, payload, (key) => {
    sent = key;
    return outcome();
  }).catch(() => undefined);
  return sent;
};

const works = () => Promise.resolve('ok');
const noAnswer = () => Promise.reject(Object.assign(new Error('Network Error'), { code: 'ERR_NETWORK' }));
const answers = (status: number) => () => Promise.reject(createMockApiError('No', status) as Error);

describe('withRetryKey', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    // A change of its own for each test: the keys outlive a test by design.
    member += 1;
    change = { user_id: `u${member}`, quantity: 2 };
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('passes on what the send returned, and its error', async () => {
    await expect(withRetryKey(URL, change, works)).resolves.toBe('ok');
    await expect(withRetryKey(URL, change, noAnswer)).rejects.toThrow('Network Error');
  });

  it('retries under the same key when nothing came back', async () => {
    const first = await keyOf(noAnswer);
    expect(await keyOf(works)).toBe(first);
  });

  it('and when the server failed, which may have been after the change was made', async () => {
    const first = await keyOf(answers(502));
    expect(await keyOf(works)).toBe(first);
  });

  it('gives a double tap one key', async () => {
    let finish: (value: string) => void = () => undefined;
    const slow = () => new Promise<string>((resolve) => (finish = resolve));
    const keys: string[] = [];
    const send = () =>
      withRetryKey(URL, change, (key) => {
        keys.push(key);
        return keys.length === 1 ? slow() : Promise.resolve('ok');
      });

    const first = send();
    await send();
    finish('ok');
    await first;

    expect(keys[1]).toBe(keys[0]);
  });

  it('uses a new key for the same change once the first is known to have worked', async () => {
    const first = await keyOf(works);
    expect(await keyOf(works)).not.toBe(first);
  });

  it('and once it was refused', async () => {
    const first = await keyOf(answers(400));
    expect(await keyOf(works)).not.toBe(first);
  });

  it('never shares a key between different changes', async () => {
    const first = await keyOf(noAnswer);
    expect(await keyOf(noAnswer, { ...change, quantity: 3 })).not.toBe(first);
    expect(await keyOf(noAnswer, change, '/inventory/items/i2/issue')).not.toBe(first);
  });

  it('treats the same change much later as a new one', async () => {
    const first = await keyOf(noAnswer);
    vi.advanceTimersByTime(11 * 60 * 1000);
    expect(await keyOf(works)).not.toBe(first);
  });
});
