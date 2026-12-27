import { useEffect, useSyncExternalStore } from 'react';
import { useOverlaySurface } from './useOverlaySurface';

/**
 * A page that wants the member's whole attention, such as an open knowledge
 * test. While one is showing, AppLayout draws the page without its menus,
 * search, notices or footer, and the "new version" banner stays away, so
 * nothing on the screen leads out of the page.
 */
let showing = 0;
const subscribers = new Set<() => void>();

const change = (by: number): void => {
  showing += by;
  for (const notify of subscribers) notify();
};

const subscribe = (onStoreChange: () => void): (() => void) => {
  subscribers.add(onStoreChange);
  return () => {
    subscribers.delete(onStoreChange);
  };
};

/** Declare this page a focused task for as long as it is mounted and `active`. */
export function useFocusedTask(active: boolean): void {
  // Also turns off the single-key navigation shortcuts.
  useOverlaySurface(active);
  useEffect(() => {
    if (!active) return;
    change(1);
    return () => change(-1);
  }, [active]);
}

/** True while a focused task is showing. */
export function useIsFocusedTask(): boolean {
  return useSyncExternalStore(
    subscribe,
    () => showing > 0,
    () => false
  );
}
