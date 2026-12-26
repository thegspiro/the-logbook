import React from 'react';
import { useNavigate } from 'react-router';
import AdminHubCardTabs from '../../../components/admin/AdminHubCardTabs';
import AdminHubLinkRow from '../../../components/admin/AdminHubLinkRow';
import AdminHubNavCard from '../../../components/admin/AdminHubNavCard';
import type { FinanceAdminAreaId, ResolvedFinanceAdminArea } from './financeAdminAreas';

/**
 * Finance Administration's two-level navigation, drawn the way Scheduling and
 * Inventory Administration draw theirs: a row of areas above a row of the
 * area's pages, with a line naming the open page and what it is for.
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

  const handleAreaChange = (areaId: FinanceAdminAreaId) => {
    const landing = areas.find((candidate) => candidate.id === areaId)?.destinations[0];
    if (landing) void navigate(landing.path);
  };

  return (
    <AdminHubNavCard
      current={
        activeDestination
          ? { label: activeDestination.label, hint: activeDestination.hint }
          : { label: selectedArea.label, hint: `${selectedArea.description}. Choose a page above.` }
      }
    >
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
      />

      {(selectedArea.destinations.length > 1 || !activeDestination) && (
        <AdminHubLinkRow
          links={selectedArea.destinations}
          activeId={activeDestination?.id}
          label={`${selectedArea.label} pages`}
        />
      )}
    </AdminHubNavCard>
  );
};

export default FinanceAdminNav;
