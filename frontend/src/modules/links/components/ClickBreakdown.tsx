/** One "where the clicks came from" list: a label, its count, and its share as a bar. */

import React, { useId } from 'react';
import { formatNumber } from '../../../utils/dateFormatting';
import type { ClickBreakdownRow } from '../types';

interface ClickBreakdownProps {
  title: string;
  rows: ClickBreakdownRow[];
  /** Said when there is nothing to list. */
  emptyText: string;
  /** Display names for the stored labels, where they differ. */
  labels?: Record<string, string> | undefined;
}

export const ClickBreakdown: React.FC<ClickBreakdownProps> = ({ title, rows, emptyText, labels }) => {
  const headingId = useId();
  const total = rows.reduce((sum, row) => sum + row.clicks, 0);
  return (
    <section className="card p-4" aria-labelledby={headingId}>
      <h2 id={headingId} className="text-theme-text-primary mb-3 text-sm font-semibold">
        {title}
      </h2>
      {rows.length === 0 ? (
        <p className="text-theme-text-secondary text-sm">{emptyText}</p>
      ) : (
        <ul className="space-y-2">
          {rows.map((row) => {
            const share = total > 0 ? Math.round((row.clicks / total) * 100) : 0;
            return (
              <li key={row.label} className="text-sm">
                <div className="flex items-baseline justify-between gap-3">
                  <span className="text-theme-text-primary min-w-0 break-all">{labels?.[row.label] ?? row.label}</span>
                  <span className="text-theme-text-secondary shrink-0 tabular-nums">
                    {formatNumber(row.clicks)} · {share}%
                  </span>
                </div>
                <div className="bg-theme-surface-secondary mt-1 h-1.5 overflow-hidden rounded-full" aria-hidden="true">
                  <div className="h-full rounded-full bg-[#2a78d6] dark:bg-[#3987e5]" style={{ width: `${share}%` }} />
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
};

export default ClickBreakdown;
