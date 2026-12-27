import React from 'react';
import { Breadcrumbs, type BreadcrumbItem } from '../ux/Breadcrumbs';
import { ADMINISTRATION_CRUMB } from './administrationCrumb';
import AdminStatLine, { type AdminStat } from './AdminStatLine';

/**
 * The header every administration page draws: trail, title,
 * description, headline numbers on one line, and the page's controls on the
 * right.
 *
 * `AdminHubFrame` renders this for the six hubs, and every other page in the
 * Administration menu renders it directly, so an officer moving from Audit Log
 * to Training Administration to Waivers reads the same shape in the same
 * place. It is the header only: section tabs beneath it are `AdminPageTabs` or a
 * hub's own nav, never a bar of the page's own.
 *
 * Deliberately no icon beside the title. The hubs never carried one, the
 * standalone pages each picked a different icon and a different red. No
 * "Administration" line above it either: the trail opens with that word.
 */

interface AdminPageHeaderProps {
  title: string;
  /** One line under the title. A ReactNode so a page can append a timestamp or a link. */
  description?: React.ReactNode;
  /**
   * Overrides the trail. Omit it and the trail is generated from the URL and
   * ends at the parent — the `<h1>` directly below already names this page,
   * and a crumb repeating it is the same name read twice. Either way the trail
   * starts at "Administration"; an empty array leaves only that crumb.
   */
  breadcrumbs?: BreadcrumbItem[] | undefined;
  /**
   * The administration hub this page belongs to when the URL does not sit
   * under it (`/members/scan` belongs to `/members/admin`). See `Breadcrumbs`.
   */
  underHub?: string | undefined;
  /**
   * The page's controls, right-aligned beside the title; drop beneath it when
   * both do not fit. On a phone they fill their own row (`page-header-actions`).
   */
  actions?: React.ReactNode;
  /** Extra classes on the outer column — spacing below the header, chiefly. */
  className?: string;
  /**
   * The page's headline numbers, drawn as one line under the description. An
   * administration page never draws a row of number tiles beneath its header.
   */
  stats?: AdminStat[] | undefined;
  /**
   * Leave the trail to the caller, who has drawn it above something of its own
   * — `SectionPageHeader` puts it above the section strip. The caller's trail
   * must still lead with `ADMINISTRATION_CRUMB`.
   */
  trailDrawnAbove?: boolean;
}

export const AdminPageHeader: React.FC<AdminPageHeaderProps> = ({
  title,
  description,
  breadcrumbs,
  underHub,
  actions,
  className = '',
  stats,
  trailDrawnAbove = false,
}) => (
  <div className={`flex flex-col gap-1 ${className}`}>
    {/* `mb-0` because the column's own gap already spaces the trail. */}
    {trailDrawnAbove ? null : (
      <Breadcrumbs
        items={breadcrumbs}
        underHub={underHub}
        className="mb-0"
        omitCurrentPage
        rootCrumb={ADMINISTRATION_CRUMB}
      />
    )}

    {/* The title's 16rem basis is what makes this row wrap. With `flex-1`
        (basis 0) the title claimed no width of its own, so the row never
        wrapped and non-shrinking actions crushed it — at 390px the <h1> was
        53px wide and the actions sat over the eyebrow. Now the actions drop
        beneath the title as soon as both cannot fit. */}
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div className="min-w-0 grow-[999] basis-64">
        <h1 className="text-theme-text-primary text-2xl font-bold break-words">{title}</h1>
        {description ? <div className="text-theme-text-muted mt-1 text-sm">{description}</div> : null}
        {stats ? (
          <div className="text-theme-text-muted mt-1 text-sm">
            <AdminStatLine stats={stats} label={`${title} figures`} />
          </div>
        ) : null}
      </div>

      {/* `page-header-actions` is every page header's phone rule: text buttons
          share their row equally, so they read as one block rather than a
          ragged stack. On a phone the actions grow, so once they wrap beneath
          the title they fill that row; the title's far larger grow keeps them
          at their own width when they still fit beside it, which is where a
          lone icon button belongs. From 640px they keep their own widths. */}
      {actions ? (
        <div className="page-header-actions flex max-w-full grow flex-wrap items-center gap-2 sm:shrink-0 sm:grow-0 sm:justify-end">
          {actions}
        </div>
      ) : null}
    </div>
  </div>
);

export default AdminPageHeader;
