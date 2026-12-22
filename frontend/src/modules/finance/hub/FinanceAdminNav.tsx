import React from 'react';
import { Link, useNavigate } from 'react-router';
import AdminHubCardTabs from '../../../components/admin/AdminHubCardTabs';
import { ScrollCueRow } from '../../../components/ux/ScrollCueRow';
import type { FinanceAdminAreaId, ResolvedFinanceAdminArea } from './financeAdminAreas';

/**
 * Finance Administration's two-level navigation, drawn the way Scheduling and
 * Inventory Administration draw theirs: area cards above a card holding the
 * area's pages, with a strip naming the open page and what it is for.
 *
 * The pages are links rather than tabs, because each is its own route.
 */

/** Matches the id prefix `FinanceAdminLayout` renders its panel under. */
export const FINANCE_ADMIN_AREA_ID_PREFIX = 'finance-admin-area';

interface FinanceAdminNavProps {
  areas: ResolvedFinanceAdminArea[];
  activeAreaId: FinanceAdminAreaId;
  /** The page the URL is, or null for a path no destination names. */
  activeDestinationId: string | null;
}

export const FinanceAdminNav: React.FC<FinanceAdminNavProps> = ({ areas, activeAreaId, activeDestinationId }) => {
  const navigate = useNavigate();

  const selectedArea = areas.find((area) => area.id === activeAreaId) ?? areas[0];
  if (!selectedArea) return null;

  const activeDestination = selectedArea.destinations.find((destination) => destination.id === activeDestinationId);
  const ActiveIcon = activeDestination?.icon;

  const handleAreaChange = (areaId: FinanceAdminAreaId) => {
    const landing = areas.find((candidate) => candidate.id === areaId)?.destinations[0];
    if (landing) void navigate(landing.path);
  };

  return (
    <div className="flex flex-col gap-4">
      <AdminHubCardTabs<FinanceAdminAreaId>
        tabs={areas.map((area) => ({
          id: area.id,
          label: area.label,
          description: area.description,
          icon: area.icon,
        }))}
        activeTab={selectedArea.id}
        onTabChange={handleAreaChange}
        label="Finance admin areas"
        idPrefix={FINANCE_ADMIN_AREA_ID_PREFIX}
        // The strip under the pages already says where the user is.
        showActiveDescription={false}
      />

      <div className="card overflow-hidden">
        {/* An intentional scroll region on a phone, declared so the mobile
            pass does not read off-screen pages as an overflow bug. The border
            sits on a wrapper so the edge fade does not erase it. */}
        <div className="border-theme-surface-border border-b">
          <ScrollCueRow
            className="flex gap-1 px-2"
            role="navigation"
            aria-label={`${selectedArea.label} pages`}
            revealKey={`${selectedArea.id}-${activeDestinationId ?? ''}`}
            data-mobile-scroll-region
          >
            {selectedArea.destinations.map((destination) => {
              const Icon = destination.icon;
              const isActive = destination.id === activeDestination?.id;
              return (
                <Link
                  key={destination.id}
                  to={destination.path}
                  aria-current={isActive ? 'page' : undefined}
                  className={`focus:ring-theme-focus-ring touch:min-h-11 -mb-px flex items-center gap-2 border-b-2 px-3 py-3 text-sm font-medium whitespace-nowrap transition-colors focus:ring-2 focus:outline-hidden focus:ring-inset ${
                    isActive
                      ? 'text-theme-text-primary border-red-800'
                      : 'text-theme-text-muted hover:text-theme-text-primary hover:border-theme-surface-border border-transparent'
                  }`}
                >
                  <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                  {destination.label}
                </Link>
              );
            })}
          </ScrollCueRow>
        </div>

        {/* Says where the officer is and what the page is for. The live region
            announces that on a change without reading out the page body. */}
        <div
          className="bg-theme-surface-secondary flex items-center gap-3 px-4 py-3"
          aria-live="polite"
          aria-atomic="true"
        >
          {activeDestination && ActiveIcon ? (
            <>
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-red-800">
                <ActiveIcon className="h-5 w-5 text-white" aria-hidden="true" />
              </span>
              <p className="text-theme-text-muted min-w-0 text-sm">
                <span className="block text-xs">{selectedArea.label}</span>
                <span className="text-theme-text-primary font-semibold">{activeDestination.label}</span>
                <span aria-hidden="true"> — </span>
                <span className="sr-only">: </span>
                {activeDestination.hint}
              </p>
            </>
          ) : (
            <p className="text-theme-text-muted min-w-0 text-sm">
              <span className="text-theme-text-primary font-semibold">{selectedArea.label}</span>
              <span aria-hidden="true"> — </span>
              <span className="sr-only">: </span>
              {selectedArea.description}. Choose a page above.
            </p>
          )}
        </div>
      </div>
    </div>
  );
};

export default FinanceAdminNav;
