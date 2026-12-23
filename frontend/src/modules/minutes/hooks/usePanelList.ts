/**
 * The list behind one of the panels on a set of minutes.
 *
 * A failed load is kept apart from an empty list: read as empty, it told a
 * secretary that nothing was attached or filed, or hid the panel altogether.
 * A failed reload keeps what is on screen and says so.
 */

import { useCallback, useEffect, useState } from 'react';

/** `fetchList` must be stable (useCallback): a new one loads the list again. */
export const usePanelList = <T>(fetchList: () => Promise<T[]>) => {
  const [items, setItems] = useState<T[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [failed, setFailed] = useState(false);

  const reload = useCallback(async () => {
    try {
      setItems(await fetchList());
      setLoaded(true);
      setFailed(false);
    } catch {
      setFailed(true);
    }
  }, [fetchList]);

  useEffect(() => {
    void reload();
  }, [reload]);

  return { items, loaded, failed, reload };
};
