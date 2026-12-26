import React, { Fragment, useId } from 'react';
import { Link } from 'react-router';
import { ArrowUpRight, type LucideIcon } from 'lucide-react';
import { ScrollCueRow } from '../ux/ScrollCueRow';
import { ADMIN_PAGE_ROW_BAND, ADMIN_TAB_ROW, adminPagePill } from './adminTabStyles';

/**
 * An area's pages as links, for a hub whose pages are routes of their own
 * (Inventory, Scheduling, Finance) and for a page that sits beneath a hub.
 * `AdminHubAreaNav` draws the same row as tabs for a hub whose pages are tabs
 * of one route. Goes inside an `AdminHubNavCard`.
 */

export interface AdminHubLink {
  id: string;
  label: string;
  hint: string;
  path: string;
  icon: LucideIcon;
  /** Opens a page outside this header, which the arrow says. */
  outside?: boolean | undefined;
}

interface AdminHubLinkRowProps {
  links: AdminHubLink[];
  activeId: string | null | undefined;
  /** Names the landmark ("Catalog pages"). */
  label: string;
  /** Open attention items per link id. */
  attentionCounts?: Record<string, number> | undefined;
}

export const AdminHubLinkRow: React.FC<AdminHubLinkRowProps> = ({ links, activeId, label, attentionCounts = {} }) => {
  const idPrefix = useId();
  return (
    <div className={ADMIN_PAGE_ROW_BAND}>
      {/* The scroller itself carries the landmark and its name, as the mobile
        pass requires of a declared scroll region. */}
      <ScrollCueRow
        className={ADMIN_TAB_ROW}
        role="navigation"
        aria-label={label}
        revealKey={`${label}-${activeId ?? ''}`}
        data-mobile-scroll-region
      >
        {links.map(({ id, label: name, hint, path, icon: Icon, outside }) => {
          const isActive = id === activeId;
          const count = attentionCounts[id] ?? 0;
          return (
            <Fragment key={id}>
              <Link
                to={path}
                aria-describedby={`${idPrefix}-${id}`}
                data-hub-label={name}
                data-hub-hint={hint}
                aria-current={isActive ? 'page' : undefined}
                title={outside ? `${name} opens its own page` : undefined}
                className={adminPagePill(isActive)}
              >
                <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                {name}
                {outside && (
                  <>
                    <ArrowUpRight className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    <span className="sr-only"> (opens its own page)</span>
                  </>
                )}
                {count > 0 && <AdminCountBadge count={count} onRed={isActive} />}
              </Link>
              {/* Beside the link, not in it, so its name stays the page's name. */}
              <span id={`${idPrefix}-${id}`} hidden>
                {hint}
              </span>
            </Fragment>
          );
        })}
      </ScrollCueRow>
    </div>
  );
};

export const AdminCountBadge: React.FC<{ count: number; onRed: boolean }> = ({ count, onRed }) => (
  <span
    className={`inline-flex min-w-6 items-center justify-center rounded-full px-1.5 py-0.5 text-xs leading-none font-semibold ${
      onRed ? 'bg-white text-red-800' : 'bg-red-800 text-white'
    }`}
  >
    {count}
    <span className="sr-only"> need attention</span>
  </span>
);

export default AdminHubLinkRow;
