import { useEffect, useLayoutEffect, useRef, type RefObject } from 'react';

import { getTodayLocalDate } from '../../utils/dateFormatting';
import { writeRosterPlace, type RosterPlace } from './rosterPlaceMemory';

/** Marks a member's row or card, so the place can be measured in either layout. */
export const ROSTER_ROW_ATTRIBUTE = 'data-roster-row';

const SAVE_DELAY_MS = 150;

/** Input that means the viewer is moving the page themselves. */
const VIEWER_INPUT = ['wheel', 'touchmove', 'keydown'] as const;

/** The rows on screen: the phone cards and the table are both in the page, one of them hidden. */
function shownRows(list: HTMLElement | null): HTMLElement[] {
  if (!list) return [];
  return Array.from(list.querySelectorAll<HTMLElement>(`[${ROSTER_ROW_ATTRIBUTE}]`)).filter(
    (row) => row.getBoundingClientRect().height > 0
  );
}

function measure(list: HTMLElement | null): Omit<RosterPlace, 'page'> | null {
  if (window.scrollY <= 0) return { row: null, offset: 0 };
  const rows = shownRows(list);
  if (rows.length === 0) return null;
  const inView = rows.findIndex((row) => row.getBoundingClientRect().bottom > 0);
  const row = inView === -1 ? rows.length - 1 : inView;
  return { row, offset: Math.round(rows[row]?.getBoundingClientRect().top ?? 0) };
}

interface UseRosterPlaceOptions {
  userId: string | undefined;
  tz: string;
  /** The filters, sort order and page size the list is drawn from. */
  view: string;
  page: number;
  /** Where the viewer was when they last had this view open today. */
  initial: RosterPlace | null;
  /** The list is drawn in full. It goes false again while the roster reloads. */
  ready: boolean;
  /** False while a search narrows the list: a search is not kept, so neither is the place in one. */
  keep: boolean;
  listRef: RefObject<HTMLElement | null>;
}

/**
 * Puts the viewer back where they were in the roster, and records where they
 * are as they move. The list is replaced by a skeleton while it loads, which
 * shortens the page and drops the browser's own scroll position, so this runs
 * on every load: the first, and the reload after a member is removed.
 */
export function useRosterPlace({ userId, tz, view, page, initial, ready, keep, listRef }: UseRosterPlaceOptions): void {
  const spot = useRef<Omit<RosterPlace, 'page'> | null>(initial);
  // The day this page of this list was opened or chosen. A roster left open
  // past midnight is still showing yesterday's page, and scrolling it must not
  // carry that page into the new day.
  const choice = JSON.stringify([view, page]);
  const chosen = useRef({ choice, day: getTodayLocalDate(tz) });

  // A viewer who starts scrolling before the list arrives is not pulled away.
  useEffect(() => {
    if (ready) return;
    const forget = () => {
      spot.current = null;
    };
    for (const type of VIEWER_INPUT) window.addEventListener(type, forget, { passive: true });
    return () => {
      for (const type of VIEWER_INPUT) window.removeEventListener(type, forget);
    };
  }, [ready]);

  useLayoutEffect(() => {
    if (!ready || !spot.current || spot.current.row === null) return;
    const rows = shownRows(listRef.current);
    // Fewer rows than before, when the last ones were removed: the last left.
    const row = rows[Math.min(spot.current.row, rows.length - 1)];
    if (!row) return;
    window.scrollTo({
      top: window.scrollY + row.getBoundingClientRect().top - spot.current.offset,
      behavior: 'instant',
    });
  }, [ready, listRef]);

  // A layout effect, so its cleanup runs before the rows leave the page. A
  // later one would measure the next page's scroll position as this list's.
  useLayoutEffect(() => {
    if (chosen.current.choice !== choice) chosen.current = { choice, day: getTodayLocalDate(tz) };
    if (!ready) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const save = () => {
      timer = undefined;
      if (!userId || !keep || !spot.current) return;
      const today = getTodayLocalDate(tz);
      if (today !== chosen.current.day) return;
      writeRosterPlace(userId, today, view, { page, ...spot.current });
    };
    const record = () => {
      spot.current = measure(listRef.current) ?? spot.current;
      if (timer === undefined) timer = setTimeout(save, SAVE_DELAY_MS);
    };
    const saveNow = () => {
      if (timer === undefined) return;
      clearTimeout(timer);
      save();
    };
    record();
    window.addEventListener('scroll', record, { passive: true });
    window.addEventListener('pagehide', saveNow);
    return () => {
      window.removeEventListener('scroll', record);
      window.removeEventListener('pagehide', saveNow);
      saveNow();
    };
  }, [ready, userId, tz, view, page, choice, keep, listRef]);
}
