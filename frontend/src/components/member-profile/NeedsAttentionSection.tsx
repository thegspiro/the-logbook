import React, { useState } from 'react';
import type { AttentionItem } from '../../utils/memberAttention';

/** Longer lists open on request, so the member's details stay near the top. */
const SHOWN_AT_FIRST = 6;

interface NeedsAttentionSectionProps {
  items: AttentionItem[];
  /** What the button on an item says; it does what `onOpen` does with it. */
  actionLabel: (item: AttentionItem) => string;
  onOpen: (item: AttentionItem) => void;
}

/** What is missing or running out on this member's record, by name. Draws nothing when nothing is. */
export const NeedsAttentionSection: React.FC<NeedsAttentionSectionProps> = ({ items, actionLabel, onOpen }) => {
  const [showAll, setShowAll] = useState(false);
  if (items.length === 0) return null;
  const shown = showAll ? items : items.slice(0, SHOWN_AT_FIRST);

  return (
    <section className="card border-theme-alert-danger-border p-6" aria-labelledby="needs-attention-heading">
      <div className="mb-3 flex items-center gap-2">
        <h2 id="needs-attention-heading" className="text-theme-text-primary text-lg font-semibold">
          Needs attention
        </h2>
        <span className="badge bg-red-800 text-white">{items.length}</span>
      </div>
      <ul className="grid grid-cols-1 gap-x-8 md:grid-cols-2">
        {shown.map((item) => {
          const label = actionLabel(item);
          return (
            <li
              key={item.key}
              className="border-theme-surface-border flex items-center justify-between gap-3 border-t py-2"
            >
              <div className="min-w-0">
                <p className="text-theme-text-primary text-sm font-medium break-words">{item.title}</p>
                <p className="text-theme-text-secondary text-sm">{item.detail}</p>
              </div>
              <button
                type="button"
                onClick={() => onOpen(item)}
                aria-label={`${label}: ${item.title}`}
                className="touch:min-h-11 shrink-0 px-1 text-sm font-medium text-blue-700 hover:text-blue-800 dark:text-blue-400 dark:hover:text-blue-300"
              >
                {label}
              </button>
            </li>
          );
        })}
      </ul>
      {items.length > SHOWN_AT_FIRST && (
        <button
          type="button"
          onClick={() => setShowAll((open) => !open)}
          aria-expanded={showAll}
          className="touch:min-h-11 mt-2 text-sm font-medium text-blue-700 hover:text-blue-800 dark:text-blue-400 dark:hover:text-blue-300"
        >
          {showAll ? 'Show fewer' : `Show all ${items.length}`}
        </button>
      )}
    </section>
  );
};

export default NeedsAttentionSection;
