/**
 * The records linked to one record (a station's photos, an apparatus's
 * documents), a page at a time. The first page is shown with the record; the
 * reader asks for the rest, so a station with hundreds of photos neither
 * loads them all nor hides all but the first page.
 */
import { useCallback, useState } from 'react';
import toast from 'react-hot-toast';
import { getErrorMessage } from '../../../utils/errorHandling';

export interface Page<T> {
  items: T[];
  total: number;
}

export interface PagedList<T> {
  items: T[];
  total: number;
  loadingMore: boolean;
  /** Load the first page again. A list that cannot load is left empty: it is
   * an extra on its record's page, never the reason the page fails. */
  reload: () => Promise<void>;
  loadMore: () => Promise<void>;
}

/** ``fetchPage`` must be stable (``useCallback``): a new one reloads nothing
 * by itself, but ``reload`` and ``loadMore`` change with it. */
export function usePagedList<T extends { id: string }>(fetchPage: (offset: number) => Promise<Page<T>>): PagedList<T> {
  const [items, setItems] = useState<T[]>([]);
  const [total, setTotal] = useState(0);
  const [loadingMore, setLoadingMore] = useState(false);

  const reload = useCallback(async () => {
    try {
      const page = await fetchPage(0);
      setItems(page.items);
      setTotal(page.total);
    } catch {
      setItems([]);
      setTotal(0);
    }
  }, [fetchPage]);

  const loadMore = useCallback(async () => {
    setLoadingMore(true);
    try {
      const page = await fetchPage(items.length);
      // A record added or removed since the first page shifts the offsets;
      // one already shown is not shown twice.
      setItems((current) => {
        const shown = new Set(current.map((i) => i.id));
        return [...current, ...page.items.filter((i) => !shown.has(i.id))];
      });
      setTotal(page.total);
    } catch (err: unknown) {
      toast.error(getErrorMessage(err, 'Could not load more'));
    } finally {
      setLoadingMore(false);
    }
  }, [fetchPage, items.length]);

  return { items, total, loadingMore, reload, loadMore };
}
