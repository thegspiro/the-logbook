import React from 'react';

/**
 * A page's headline numbers on one line under its title: the only way an
 * administration page shows them. They used to be a row of tiles, which put
 * ~130px between the title and the work on every page that had them.
 */

export interface AdminStat {
  key: string;
  label: string;
  /** Undefined while it loads: the space is held so nothing below moves. */
  value: string | number | undefined;
  /** What the number covers ("in the next 30 days"): a tooltip, and read to a screen reader. */
  context?: string | undefined;
  hiddenOnPhone?: boolean | undefined;
}

interface AdminStatLineProps {
  stats: AdminStat[];
  /** Names the list for a screen reader. */
  label?: string | undefined;
  /** Drawn at the end of the line, such as the attention button. */
  children?: React.ReactNode;
}

export const AdminStatLine: React.FC<AdminStatLineProps> = ({ stats, label = 'Headline metrics', children }) => (
  <div className="flex flex-wrap items-center gap-x-5 gap-y-1">
    {stats.length > 0 && (
      <ul aria-label={label} className="flex flex-wrap items-center gap-x-5 gap-y-1">
        {stats.map((stat) => (
          <li key={stat.key} title={stat.context} className={stat.hiddenOnPhone ? 'max-sm:hidden' : undefined}>
            {stat.label}{' '}
            {stat.value === undefined ? (
              <span
                aria-hidden="true"
                className="shimmer-skeleton inline-block h-4 w-8 rounded align-middle"
                data-testid="stat-loading"
              />
            ) : (
              <strong className="text-theme-text-primary text-base font-bold tabular-nums">{stat.value}</strong>
            )}
            {stat.context && <span className="sr-only">, {stat.context}</span>}
          </li>
        ))}
      </ul>
    )}
    {children}
  </div>
);

export default AdminStatLine;
