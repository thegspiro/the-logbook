/**
 * Where a member was in the roster — the page and how far down it — kept for
 * the rest of the day beside the filter choices in rosterFilterMemory.
 *
 * Owner request, 2026-12-26: an officer editing members one after another
 * should come back from each one to the same part of the list. A place only
 * means something in the list it was taken from, so each is stored under the
 * filters, sort order and page size that drew that list. A row is stored by its
 * number on the page rather than by member, so nothing here identifies anybody
 * to the next person at a shared station computer.
 */

const ROSTER_PLACE_PREFIX = 'members_roster_place:';

export const rosterPlaceKey = (userId: string): string => `${ROSTER_PLACE_PREFIX}${userId}`;

export interface RosterPlace {
  page: number;
  /** The first row in view, counted from 0 on its page; null at the top of the screen. */
  row: number | null;
  /** That row's distance from the top of the window, in pixels. */
  offset: number;
}

interface StoredView extends RosterPlace {
  view: string;
}

interface StoredRosterPlaces {
  day: string;
  /** Newest first. */
  places: StoredView[];
}

/**
 * One for the list a viewer chose, one for a list a dashboard link opened, and
 * a little room besides.
 */
const MAX_VIEWS = 4;

function isStoredView(value: unknown): value is StoredView {
  if (typeof value !== 'object' || value === null) return false;
  const v = value as Record<string, unknown>;
  return (
    typeof v.view === 'string' &&
    Number.isInteger(v.page) &&
    (v.page as number) >= 1 &&
    (v.row === null || (Number.isInteger(v.row) && (v.row as number) >= 0)) &&
    Number.isFinite(v.offset)
  );
}

function parseStored(raw: string | null): StoredRosterPlaces | null {
  if (raw === null) return null;
  try {
    const stored = JSON.parse(raw) as Partial<StoredRosterPlaces> | null;
    if (typeof stored?.day !== 'string' || !Array.isArray(stored.places)) return null;
    return { day: stored.day, places: stored.places.filter(isStoredView) };
  } catch {
    return null;
  }
}

/** Remove every member's record that is not from `day`, or cannot be read. */
function sweepOtherDays(day: string): void {
  const keys: string[] = [];
  for (let i = 0; i < localStorage.length; i += 1) {
    const key = localStorage.key(i);
    if (key?.startsWith(ROSTER_PLACE_PREFIX)) keys.push(key);
  }
  for (const key of keys) {
    if (parseStored(localStorage.getItem(key))?.day !== day) localStorage.removeItem(key);
  }
}

/** Where this member was in this view of the roster earlier today, or null. */
export function readRosterPlace(userId: string, day: string, view: string): RosterPlace | null {
  try {
    sweepOtherDays(day);
    const found = parseStored(localStorage.getItem(rosterPlaceKey(userId)))?.places.find((p) => p.view === view);
    return found ? { page: found.page, row: found.row, offset: found.offset } : null;
  } catch {
    // Storage unavailable (private browsing): the roster opens at its top.
    return null;
  }
}

export function writeRosterPlace(userId: string, day: string, view: string, place: RosterPlace): void {
  try {
    const stored = parseStored(localStorage.getItem(rosterPlaceKey(userId)));
    const others = stored?.day === day ? stored.places.filter((p) => p.view !== view) : [];
    const next: StoredRosterPlaces = { day, places: [{ view, ...place }, ...others].slice(0, MAX_VIEWS) };
    localStorage.setItem(rosterPlaceKey(userId), JSON.stringify(next));
  } catch {
    // Storage full or unavailable: the place lasts only as long as the page.
  }
}
