/**
 * The state `QuartermasterLayout` shares with the page drawn inside it.
 *
 * Its own module so the layout file exports only components, which is what
 * keeps React fast refresh working on it.
 */

import { createContext, useContext, useEffect, useRef } from 'react';
import type { QuartermasterData } from '../hooks/useQuartermasterData';

export interface CounterMember {
  userId: string;
  memberName: string;
}

export interface QuartermasterShell {
  data: QuartermasterData;
  /** Open the scan window to give this member gear. */
  handOut: (member: CounterMember) => void;
  /** Open the list of what this member holds, to take some of it back; `recordId` comes ticked. */
  takeBack: (member: CounterMember, recordId?: string) => void;
  /** As `takeBack`, choosing the member first. */
  chooseTakeBack: () => void;
  /** Goes up each time gear is handed out or taken back from the header's windows. */
  completions: number;
}

export const QuartermasterShellContext = createContext<QuartermasterShell | null>(null);

/** The Quartermaster header's state, for a page drawn inside it; null outside it. */
export const useQuartermasterShell = (): QuartermasterShell | null => useContext(QuartermasterShellContext);

/**
 * Runs `onComplete` when a hand-out or return finishes in the header's windows,
 * for a page that loads a list of its own: the header reloads only the queues,
 * so the page would keep showing what was true before. Does nothing outside
 * the Quartermaster header.
 */
export const useCounterCompletion = (onComplete: () => void): void => {
  const completions = useQuartermasterShell()?.completions ?? 0;
  const seen = useRef(completions);
  const latest = useRef(onComplete);
  useEffect(() => {
    latest.current = onComplete;
  });
  useEffect(() => {
    // The page has just loaded its list on mount; only a later change is news.
    if (seen.current === completions) return;
    seen.current = completions;
    latest.current();
  }, [completions]);
};

/**
 * The other direction: reloads the header's figures and badges after a page
 * settles something itself, so the two never give different counts. Does
 * nothing outside the Quartermaster header.
 */
export const useRefreshHeader = (): (() => void) => {
  const shell = useQuartermasterShell();
  return () => void shell?.data.reload();
};
