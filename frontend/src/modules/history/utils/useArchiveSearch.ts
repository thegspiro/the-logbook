/**
 * Searching the archive as someone types, for the record pickers.
 *
 * A search that fails and a search that finds nothing are told apart, so a
 * picker can say which happened instead of showing nothing for both.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import type React from 'react';

export type SearchStatus = 'idle' | 'searching' | 'done' | 'failed';

export interface ArchiveSearch<T> {
  results: T[];
  status: SearchStatus;
  /** Forget what was found, as when one of the results is chosen. */
  clear: () => void;
}

const DELAY_MS = 250;

export function useArchiveSearch<T>(
  query: string,
  search: (term: string) => Promise<T[]>,
  minLength = 2
): ArchiveSearch<T> {
  const [results, setResults] = useState<T[]>([]);
  const [status, setStatus] = useState<SearchStatus>('idle');
  const latest = useRef(search);
  useEffect(() => {
    latest.current = search;
  });

  const term = query.trim();
  useEffect(() => {
    if (term.length < minLength) {
      setResults([]);
      setStatus('idle');
      return undefined;
    }
    let cancelled = false;
    setStatus('searching');
    const timer = window.setTimeout(() => {
      latest
        .current(term)
        .then((found) => {
          if (cancelled) return;
          setResults(found);
          setStatus('done');
        })
        .catch(() => {
          if (cancelled) return;
          setResults([]);
          setStatus('failed');
        });
    }, DELAY_MS);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [term, minLength]);

  const clear = useCallback(() => {
    setResults([]);
    setStatus('idle');
  }, []);

  return { results, status, clear };
}

/** A search box inside a record's form: Enter must not save the record. */
export const keepEnterFromSaving = (event: React.KeyboardEvent<HTMLInputElement>) => {
  if (event.key === 'Enter') event.preventDefault();
};
