import React, { Fragment, useRef } from 'react';
import type { LucideIcon } from 'lucide-react';
import AdminHubCardTabs from './AdminHubCardTabs';
import AdminHubNavCard from './AdminHubNavCard';
import { AdminCountBadge } from './AdminHubLinkRow';
import { ADMIN_PAGE_ROW_BAND, ADMIN_TAB_ROW, adminPagePill } from './adminTabStyles';
import { ScrollCueRow } from '../ux/ScrollCueRow';

/**
 * An administration hub's two-level navigation: a row of areas above a
 * row of the chosen area's pages, with a line naming the open page and what it
 * is for (`AdminHubNavCard`). An area with a single page draws no second row.
 *
 * Every area is on screen at once from sm up, and pointing at one says what it
 * holds, so an officer looking for the CSV import or the payment queue does not
 * have to open sections to find out. The areas are the shared
 * `AdminHubCardTabs`; the page row under them is the second level. Both are tablists with roving
 * focus, for hubs whose pages are tabs of one route (Training, Events, Members,
 * the Department Store). Scheduling and Inventory draw
 * `AdminHubLinkRow` instead, because each of their pages is a route.
 *
 * The page renders the panels these tabs control. The areas' panel ids
 * follow `AdminHubCardTabs` (`${idPrefix}-panel-${area}`); the page tabs'
 * come from `tabPanelId`, which the hub shares with its own panels so the two
 * cannot disagree.
 */

export interface AdminHubAreaNavDestination<T extends string = string> {
  id: T;
  label: string;
  icon: LucideIcon;
}

export interface AdminHubAreaNavArea<A extends string, D> {
  id: A;
  label: string;
  description: string;
  icon: LucideIcon;
  destinations: D[];
}

interface AdminHubAreaNavProps<A extends string, T extends string, D extends AdminHubAreaNavDestination<T>> {
  /** The areas this viewer sees, already filtered by the hub. */
  areas: AdminHubAreaNavArea<A, D>[];
  activeArea: AdminHubAreaNavArea<A, D>;
  activeTab: T;
  onAreaChange: (area: A) => void;
  onTabChange: (tab: T) => void;
  /** Open attention items per page id, from the hub summary. */
  attentionCounts: Record<string, number>;
  /** The line under the tabs saying what a page is for. */
  hintOf: (destination: D) => string;
  /**
   * The name the line gives a page whose screen has one of its own, separate
   * from its tab label — Records › Sessions is the Create Training Session
   * form. Absent, the line uses the tab label.
   */
  titleOf?: (destination: D) => string;
  /** Names the area tablist ("Training admin areas"). */
  label: string;
  /** Prefix for the area tabs' ids, unique on the page. */
  idPrefix: string;
  /** Element id of a page tab, and of the panel the hub renders for it. */
  tabId: (area: A, tab: T) => string;
  tabPanelId: (area: A, tab: T) => string;
}

export function AdminHubAreaNav<A extends string, T extends string, D extends AdminHubAreaNavDestination<T>>({
  areas,
  activeArea,
  activeTab,
  onAreaChange,
  onTabChange,
  attentionCounts,
  hintOf,
  titleOf,
  label,
  idPrefix,
  tabId,
  tabPanelId,
}: AdminHubAreaNavProps<A, T, D>) {
  const destinationRefs = useRef<Record<string, HTMLButtonElement | null>>({});
  const destinationIds = activeArea.destinations.map((destination) => destination.id);
  const activeDestination =
    activeArea.destinations.find((destination) => destination.id === activeTab) ?? activeArea.destinations[0];
  const activeTitle = activeDestination ? (titleOf?.(activeDestination) ?? activeDestination.label) : '';

  const areaCount = (area: AdminHubAreaNavArea<A, D>) =>
    area.destinations.reduce((total, destination) => total + (attentionCounts[destination.id] ?? 0), 0);

  /**
   * `focusedId` is the tab the keystroke came from, not the selected one:
   * browser back/forward changes the selection without moving focus, and
   * stepping from the selection would skip the tab the user was actually on.
   */
  const handleKeyDown = (event: React.KeyboardEvent<HTMLButtonElement>, focusedId: T) => {
    const focusedIndex = destinationIds.indexOf(focusedId);
    let nextIndex: number | undefined;
    if (event.key === 'ArrowRight') nextIndex = (focusedIndex + 1) % destinationIds.length;
    if (event.key === 'ArrowLeft') nextIndex = (focusedIndex - 1 + destinationIds.length) % destinationIds.length;
    if (event.key === 'Home') nextIndex = 0;
    if (event.key === 'End') nextIndex = destinationIds.length - 1;
    if (nextIndex === undefined) return;

    event.preventDefault();
    const nextId = destinationIds[nextIndex];
    if (nextId === undefined) return;
    onTabChange(nextId);
    destinationRefs.current[nextId]?.focus();
  };

  return (
    <AdminHubNavCard current={activeDestination && { label: activeTitle, hint: hintOf(activeDestination) }}>
      <AdminHubCardTabs<A>
        tabs={areas.map((area) => ({
          id: area.id,
          label: area.label,
          description: area.description,
          icon: area.icon,
          count: areaCount(area),
        }))}
        activeTab={activeArea.id}
        onTabChange={onAreaChange}
        label={label}
        idPrefix={idPrefix}
      />

      {activeArea.destinations.length === 1 &&
        activeArea.destinations.map((destination) => (
          // The hub labels the page's panel by its tab. With no row drawn, the
          // name still has to exist for the panel to have one.
          <span key={destination.id} id={tabId(activeArea.id, destination.id)} hidden>
            {destination.label}
          </span>
        ))}
      {activeArea.destinations.length > 1 && (
        <div className={ADMIN_PAGE_ROW_BAND}>
          {/* Declared an intentional scroll region so the mobile pass stops
              reading off-screen pages as an overflow bug. No tabIndex: a tablist
              using roving tabindex stays out of the tab order (ARIA APG), and
              arrowing through its tabs scrolls the far end into view. */}
          <ScrollCueRow
            className={ADMIN_TAB_ROW}
            role="tablist"
            aria-label={`${activeArea.label} pages`}
            revealKey={`${activeArea.id}-${activeTab}`}
            data-mobile-scroll-region
          >
            {activeArea.destinations.map((destination) => {
              const Icon = destination.icon;
              const isActive = destination.id === activeTab;
              const count = attentionCounts[destination.id] ?? 0;
              return (
                <Fragment key={destination.id}>
                  <button
                    aria-describedby={`${tabId(activeArea.id, destination.id)}-description`}
                    id={tabId(activeArea.id, destination.id)}
                    ref={(element) => {
                      destinationRefs.current[destination.id] = element;
                    }}
                    type="button"
                    role="tab"
                    data-hub-label={titleOf?.(destination) ?? destination.label}
                    data-hub-hint={hintOf(destination)}
                    aria-selected={isActive}
                    aria-controls={tabPanelId(activeArea.id, destination.id)}
                    tabIndex={isActive ? 0 : -1}
                    onClick={() => onTabChange(destination.id)}
                    onKeyDown={(event) => handleKeyDown(event, destination.id)}
                    className={adminPagePill(isActive)}
                  >
                    <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                    {destination.label}
                    {count > 0 && <AdminCountBadge count={count} onRed={isActive} />}
                  </button>
                  {/* Beside the tab, not in it, so its name stays the page's name. */}
                  <span id={`${tabId(activeArea.id, destination.id)}-description`} hidden>
                    {hintOf(destination)}
                  </span>
                </Fragment>
              );
            })}
          </ScrollCueRow>
        </div>
      )}
    </AdminHubNavCard>
  );
}

export default AdminHubAreaNav;
