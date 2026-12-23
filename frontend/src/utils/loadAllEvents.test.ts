import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { EventListItem } from '../types/event';

const getEvents = vi.fn();
vi.mock('../services/api', () => ({
  eventService: { getEvents: (...args: unknown[]) => getEvents(...args) as unknown },
}));

import { EVENT_LIST_PAGE, loadAllEvents } from './loadAllEvents';

const page = (from: number, count: number) =>
  Array.from({ length: count }, (_, i) => ({ id: `e${from + i}` }) as EventListItem);

describe('loadAllEvents', () => {
  beforeEach(() => {
    getEvents.mockReset();
  });

  it('reads on until a page comes back short', async () => {
    getEvents.mockResolvedValueOnce(page(0, EVENT_LIST_PAGE)).mockResolvedValueOnce(page(EVENT_LIST_PAGE, 3));

    const events = await loadAllEvents({ end_after: 'now' });

    expect(events).toHaveLength(EVENT_LIST_PAGE + 3);
    expect(getEvents.mock.calls).toEqual([
      [{ end_after: 'now', skip: 0, limit: EVENT_LIST_PAGE }],
      [{ end_after: 'now', skip: EVENT_LIST_PAGE, limit: EVENT_LIST_PAGE }],
    ]);
  });

  it('lists once an event that moved between two pages while they were read', async () => {
    getEvents.mockResolvedValueOnce(page(0, EVENT_LIST_PAGE)).mockResolvedValueOnce(page(EVENT_LIST_PAGE - 1, 1));

    expect(await loadAllEvents({})).toHaveLength(EVENT_LIST_PAGE);
  });
});
