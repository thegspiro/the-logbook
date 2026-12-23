import { eventService } from '../services/api';
import type { EventListItem } from '../types/event';

/** The most the list endpoint returns at once (`limit` in endpoints/events.py). */
export const EVENT_LIST_PAGE = 500;

/**
 * Every event the filters match, however many pages that takes.
 *
 * A screen that searches, sorts, filters and exports what it holds has to hold
 * all of it: the endpoint returns 100 by default, soonest first, so a
 * department with a few weekly series lost everything after the first months
 * and nothing on the page said so.
 */
export async function loadAllEvents(
  params: Omit<NonNullable<Parameters<typeof eventService.getEvents>[0]>, 'skip' | 'limit'>
): Promise<EventListItem[]> {
  const all = new Map<string, EventListItem>();
  for (let skip = 0; ; skip += EVENT_LIST_PAGE) {
    const page = await eventService.getEvents({ ...params, skip, limit: EVENT_LIST_PAGE });
    for (const event of page) all.set(event.id, event);
    if (page.length < EVENT_LIST_PAGE) return [...all.values()];
  }
}
