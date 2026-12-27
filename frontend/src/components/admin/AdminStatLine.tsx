import React, { useId, useState } from 'react';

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
  /**
   * What the number covers ("in the next 30 days"). It makes the figure a
   * button that shows this beside it: a tooltip alone never opens for a finger
   * or the keyboard.
   */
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

const StatFigure: React.FC<{ stat: AdminStat }> = ({ stat }) => (
  <>
    {stat.label}{' '}
    {stat.value === undefined ? (
      <span
        aria-hidden="true"
        className="shimmer-skeleton inline-block h-4 w-8 rounded align-middle"
        data-testid="stat-loading"
      />
    ) : (
      // As wide as its placeholder, up to three digits. Narrower, the figures
      // took two rows on a phone while loading and one after, and the page
      // under them jumped. A figure with a context is left alone: its underline
      // stops at an inline-block.
      <strong
        className={`text-theme-text-primary text-base font-bold tabular-nums ${stat.context ? '' : 'inline-block min-w-8'}`}
      >
        {stat.value}
      </strong>
    )}
  </>
);

export const AdminStatLine: React.FC<AdminStatLineProps> = ({ stats, label = 'Headline metrics', children }) => {
  const [openKey, setOpenKey] = useState<string | null>(null);
  const idPrefix = useId();

  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
      {stats.length > 0 && (
        <ul aria-label={label} className="flex flex-wrap items-center gap-x-4 gap-y-1">
          {stats.map((stat) => {
            const isOpen = openKey === stat.key;
            const contextId = `${idPrefix}-${stat.key}`;
            return (
              <li key={stat.key} className={stat.hiddenOnPhone ? 'max-sm:hidden' : undefined}>
                {stat.context ? (
                  <>
                    <button
                      type="button"
                      title={stat.context}
                      aria-expanded={isOpen}
                      aria-describedby={contextId}
                      onClick={() => setOpenKey(isOpen ? null : stat.key)}
                      className="focus:ring-theme-focus-ring touch:min-h-11 rounded text-left underline decoration-dotted underline-offset-4 focus:ring-2 focus:outline-hidden"
                    >
                      <StatFigure stat={stat} />
                    </button>
                    <span id={contextId} hidden={!isOpen} className="ml-1.5">
                      {stat.context}
                    </span>
                  </>
                ) : (
                  <StatFigure stat={stat} />
                )}
              </li>
            );
          })}
        </ul>
      )}
      {children}
    </div>
  );
};

export default AdminStatLine;
