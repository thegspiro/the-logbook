/**
 * The state `QuartermasterLayout` shares with the page drawn inside it.
 *
 * Its own module so the layout file exports only components, which is what
 * keeps React fast refresh working on it.
 */

import { createContext, useContext } from 'react';
import type { QuartermasterData } from '../hooks/useQuartermasterData';

export interface CounterMember {
  userId: string;
  memberName: string;
}

export interface QuartermasterShell {
  data: QuartermasterData;
  /** Open the scan window to give this member gear. */
  handOut: (member: CounterMember) => void;
  /** Open the list of what this member holds, to take some of it back. */
  takeBack: (member: CounterMember) => void;
  /** As `takeBack`, choosing the member first. */
  chooseTakeBack: () => void;
}

export const QuartermasterShellContext = createContext<QuartermasterShell | null>(null);

/** The Quartermaster header's state, for a page drawn inside it; null outside it. */
export const useQuartermasterShell = (): QuartermasterShell | null => useContext(QuartermasterShellContext);
