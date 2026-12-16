/**
 * Whether the navigation offers "Hours Board".
 *
 * The department switches the board on for every member, which is a setting
 * rather than a permission, so `checkPermission` cannot answer it; the
 * backend does (`GET /hours-board/status`). Fetched once per signed-in member,
 * like `useLeaveRequestNav`; the settings section refreshes it after a save so
 * the entry follows the switch.
 */

import { useEffect } from 'react';
import { create } from 'zustand';
import { hoursBoardService } from '../services/hoursBoardService';

interface HoursBoardNavState {
  /** The member the answer is for; a different member asks again. */
  userId: string | null;
  enabled: boolean;
  loading: boolean;
  load: (userId: string, force?: boolean) => Promise<void>;
}

export const useHoursBoardNavStore = create<HoursBoardNavState>((set, get) => ({
  userId: null,
  enabled: false,
  loading: false,
  load: async (userId, force = false) => {
    if (get().loading || (!force && get().userId === userId)) return;
    set({ loading: true });
    try {
      const status = await hoursBoardService.getStatus();
      set({ userId, enabled: status.enabled === true, loading: false });
    } catch {
      // A navigation hint, not a gate: on failure the entry is not offered,
      // and the page still answers for anyone who opens it.
      set({ userId, enabled: false, loading: false });
    }
  },
}));

/** True when the menu should offer the board to this member. */
export function useHoursBoardNav(userId: string | null | undefined): boolean {
  const known = useHoursBoardNavStore((s) => s.userId);
  const enabled = useHoursBoardNavStore((s) => s.enabled);
  const load = useHoursBoardNavStore((s) => s.load);

  useEffect(() => {
    if (userId && known !== userId) void load(userId);
  }, [userId, known, load]);

  return Boolean(userId && known === userId && enabled);
}
