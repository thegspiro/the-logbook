import { describe, it, expect, beforeEach, vi } from 'vitest';
import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import type { AxiosInstance } from 'axios';
import {
  GENERIC_HELD_STALE_MS,
  GENERIC_QUEUE_MAX_RETRIES,
  enqueueGeneric,
  flushOne,
  getGenericItem,
  isGenericSendable,
  listGenericPending,
  putGenericItem,
  type GenericQueuedItem,
} from './genericOfflineQueue';

// Every entry is stamped with the signed-in member (FE3-34-5). The real store
// pulls in the API client; only who is signed in matters here.
vi.mock('../stores/authStore', () => ({
  useAuthStore: { getState: () => ({ isAuthenticated: true, user: { id: 'member-1' } }) },
}));

/**
 * Against fake-indexeddb, a real IndexedDB, for the reason offlineQueue.test.ts
 * gives: the queue is a thin layer over it, and a mock would only test itself.
 */

const axiosThat = (post: (url: string, body: unknown) => Promise<unknown>) => ({ post }) as unknown as AxiosInstance;

const held = (over: Partial<GenericQueuedItem> = {}): GenericQueuedItem => ({
  id: 'session-1',
  kind: 'nfc-put-away',
  url: '/inventory/nfc/put-away/replay',
  body: { taps: [] },
  label: 'Put away',
  queuedAt: 1_000,
  retries: 0,
  held: true,
  updatedAt: 1_000,
  ...over,
});

describe('genericOfflineQueue', () => {
  beforeEach(() => {
    globalThis.indexedDB = new IDBFactory();
    vi.restoreAllMocks();
  });

  describe('held entries', () => {
    it('writes and rewrites an entry under one id', async () => {
      await putGenericItem(held({ body: { taps: [1] } }));
      await putGenericItem(held({ body: { taps: [1, 2] } }));

      const all = await listGenericPending();
      expect(all).toHaveLength(1);
      expect((await getGenericItem('session-1'))?.body).toEqual({ taps: [1, 2] });
    });

    it('is not sendable while being written, and is once released', () => {
      expect(isGenericSendable(held(), 2_000)).toBe(false);
      expect(isGenericSendable(held({ held: false }), 2_000)).toBe(true);
    });

    it('is sent anyway once it has gone quiet, so a closed tab does not strand it', () => {
      expect(isGenericSendable(held(), 1_000 + GENERIC_HELD_STALE_MS - 1)).toBe(false);
      expect(isGenericSendable(held(), 1_000 + GENERIC_HELD_STALE_MS)).toBe(true);
    });

    it('treats an ordinary entry as sendable', async () => {
      const item = await enqueueGeneric('event-rsvp', '/events/1/rsvp', {}, 'RSVP');
      expect(isGenericSendable(item)).toBe(true);
    });
  });

  describe('flushOne', () => {
    it('removes a sent entry and hands the answer on', async () => {
      const item = await enqueueGeneric('nfc-shelf-audit', '/inventory/nfc/audits/replay', { a: 1 }, 'Audit');
      const onSynced = vi.fn();

      const ok = await flushOne(
        item,
        axiosThat(() => Promise.resolve({ data: { audit: null } })),
        onSynced
      );

      expect(ok).toBe(true);
      expect(onSynced).toHaveBeenCalledWith({ audit: null });
      expect(await getGenericItem(item.id)).toBeNull();
    });

    it('does not count a send that never reached the server against the item', async () => {
      const item = await enqueueGeneric('training-submission', '/training/submissions', {}, 'Drill');
      const noSignal = axiosThat(() => Promise.reject(Object.assign(new Error('Network Error'), { request: {} })));

      for (let attempt = 0; attempt < GENERIC_QUEUE_MAX_RETRIES + 2; attempt += 1) {
        expect(await flushOne(item, noSignal)).toBe(false);
      }

      expect((await getGenericItem(item.id))?.retries).toBe(0);
    });

    it.each([502, 503, 504, 429, 408, 401])(
      'keeps an item the server answers with a retryable %i, however often',
      async (status) => {
        // A deploy or a restart answers 502/503 for minutes, and every app
        // open, reconnect and tap on "Click to retry" was a strike: five, and
        // the member's only copy of the drill log was deleted.
        const item = await enqueueGeneric('training-submission', '/training/submissions', {}, 'Drill');
        const unavailable = axiosThat(() =>
          Promise.reject(Object.assign(new Error('Request failed'), { response: { status }, request: {} }))
        );

        const sent: boolean[] = [];
        for (let attempt = 0; attempt < GENERIC_QUEUE_MAX_RETRIES + 2; attempt += 1) {
          const current = await getGenericItem(item.id);
          sent.push(current ? await flushOne(current, unavailable) : true);
        }

        // `true` would mean sent or gone; every attempt must leave it queued.
        expect(sent).toEqual(new Array<boolean>(GENERIC_QUEUE_MAX_RETRIES + 2).fill(false));
        expect((await getGenericItem(item.id))?.retries).toBe(0);
      }
    );

    it('still gives up on a request the server keeps refusing', async () => {
      const item = await enqueueGeneric('training-submission', '/training/submissions', {}, 'Drill');
      const refused = axiosThat(() =>
        Promise.reject(
          Object.assign(new Error('Request failed'), { response: { status: 422, data: { detail: 'Bad date' } } })
        )
      );
      const onDiscarded = vi.fn();

      let current: GenericQueuedItem | null = item;
      for (let attempt = 0; attempt < GENERIC_QUEUE_MAX_RETRIES && current; attempt += 1) {
        await flushOne(current, refused, undefined, onDiscarded);
        current = await getGenericItem(item.id);
      }

      expect(current).toBeNull();
      expect(onDiscarded).toHaveBeenCalledTimes(1);
      expect(onDiscarded).toHaveBeenCalledWith('Bad date');
    });
  });
});
