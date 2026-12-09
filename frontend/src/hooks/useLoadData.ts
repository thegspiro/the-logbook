import { useState, useEffect, useCallback, useRef } from 'react';

/**
 * Loads data from an async function on mount and provides a reload trigger.
 *
 * A failure keeps `data` as it was and sets `error`. It used to be swallowed,
 * and every caller then showed its initial empty value as an empty
 * department ("No pathways configured yet"), which invites an officer to
 * re-create what already exists. A caller that renders an empty state should
 * check `error` first.
 */
function useLoadData<T>(
  loadFn: () => Promise<T>,
  initial: T
): { data: T; loading: boolean; error: boolean; reload: () => void } {
  const [data, setData] = useState<T>(initial);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  // A reload while an earlier load is in flight: only the newest may write,
  // or an older answer landing last puts stale rows back on screen.
  const seq = useRef(0);

  const load = useCallback(async () => {
    const current = ++seq.current;
    setLoading(true);
    try {
      const result = await loadFn();
      if (current !== seq.current) return;
      setData(result);
      setError(false);
    } catch {
      if (current !== seq.current) return;
      setError(true);
    } finally {
      if (current === seq.current) setLoading(false);
    }
  }, [loadFn]);

  useEffect(() => {
    void load();
  }, [load]);

  const reload = useCallback(() => {
    void load();
  }, [load]);

  return { data, loading, error, reload };
}

export default useLoadData;
