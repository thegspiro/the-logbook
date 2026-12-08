/**
 * The control under a linked list that has more than its first page: how
 * many are shown, and a button for the next page.
 */
import React from 'react';
import type { PagedList } from '../hooks/usePagedList';

interface ShowMoreProps {
  list: PagedList<{ id: string }>;
  /** What the list holds, for the button: "photos", "documents". */
  noun: string;
}

export const ShowMore: React.FC<ShowMoreProps> = ({ list, noun }) => {
  if (list.items.length >= list.total) return null;
  return (
    <div className="mt-3 flex flex-wrap items-center gap-3 text-sm">
      <span className="text-theme-text-secondary">
        Showing {list.items.length} of {list.total}
      </span>
      <button
        type="button"
        onClick={() => void list.loadMore()}
        disabled={list.loadingMore}
        className="btn-secondary rounded-md px-3 py-2"
      >
        {list.loadingMore ? 'Loading…' : `Show more ${noun}`}
      </button>
    </div>
  );
};
