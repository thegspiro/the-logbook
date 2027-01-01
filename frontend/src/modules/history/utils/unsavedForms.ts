/**
 * How many forms on the page hold something not saved. Each tab's editor keeps
 * its own fields, so the page that guards the links cannot see them itself.
 */
import { createContext, useContext, useEffect, type Dispatch, type SetStateAction } from 'react';

export const UnsavedFormsContext = createContext<Dispatch<SetStateAction<number>> | null>(null);

/** Counts this form among the page's unsaved ones while it is changed and open. */
export function useMarkUnsaved(changed: boolean): void {
  const setCount = useContext(UnsavedFormsContext);
  useEffect(() => {
    if (!changed || !setCount) return undefined;
    setCount((count) => count + 1);
    return () => setCount((count) => count - 1);
  }, [changed, setCount]);
}
