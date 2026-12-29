import React from 'react';
import { useNavigate } from 'react-router';
import AdminHubCardTabs from '../../../components/admin/AdminHubCardTabs';
import AdminHubLinkRow from '../../../components/admin/AdminHubLinkRow';
import AdminHubNavCard from '../../../components/admin/AdminHubNavCard';
import type { InventoryAdminAreaId, ResolvedInventoryAdminArea } from '../pages/inventoryAdminAreas';

/**
 * Inventory Administration's two-level navigation, drawn the way Training
 * Administration's is: a row of areas above a row of the area's pages, with
 * a line naming the open page and what it is for.
 *
 * The areas are the shared `AdminHubCardTabs`. The pages under them are
 * links rather than tabs, because each is its own route — and some open a page
 * outside this header altogether (the kiosk, the NFC scanning tools, the
 * store's console), which a tab cannot honestly promise. Those carry an arrow
 * saying so.
 */

/** Matches the id prefix `InventoryAdminLayout` renders its panel under. */
export const INVENTORY_ADMIN_AREA_ID_PREFIX = 'inventory-admin-area';

interface InventoryAdminNavProps {
  areas: ResolvedInventoryAdminArea[];
  /** The area the URL is in. */
  activeAreaId: InventoryAdminAreaId;
  /**
   * The area whose pages are shown. Usually the URL's, but an area whose every
   * page opens outside the header (the store) cannot be navigated to, so
   * choosing it only selects it. Held by the layout, which labels its panel
   * by it.
   */
  selectedAreaId: InventoryAdminAreaId;
  onSelectArea: (area: InventoryAdminAreaId) => void;
  /** The page the URL is, or null for a path no destination names. */
  activeDestinationId: string | null;
  /** Open attention items per destination id. */
  attentionCounts: Record<string, number>;
  /** Names the tab row. */
  label?: string;
}

export const InventoryAdminNav: React.FC<InventoryAdminNavProps> = ({
  areas,
  activeAreaId,
  activeDestinationId,
  selectedAreaId,
  onSelectArea,
  attentionCounts,
  label = 'Inventory admin areas',
}) => {
  const navigate = useNavigate();

  const selectedArea = areas.find((area) => area.id === selectedAreaId) ?? areas[0];
  if (!selectedArea) return null;

  const activeDestination =
    selectedArea.id === activeAreaId
      ? selectedArea.destinations.find((destination) => destination.id === activeDestinationId)
      : undefined;

  const areaCount = (area: ResolvedInventoryAdminArea) =>
    area.destinations.reduce((total, destination) => total + (attentionCounts[destination.id] ?? 0), 0);

  const handleAreaChange = (areaId: InventoryAdminAreaId) => {
    const area = areas.find((candidate) => candidate.id === areaId);
    const landing = area?.destinations.find((destination) => !destination.outside);
    if (landing) {
      void navigate(landing.path);
    } else {
      onSelectArea(areaId);
    }
  };

  return (
    <AdminHubNavCard
      current={
        activeDestination
          ? { label: activeDestination.label, hint: activeDestination.hint }
          : { label: selectedArea.label, hint: `${selectedArea.description}. Choose a page above.` }
      }
    >
      <AdminHubCardTabs<InventoryAdminAreaId>
        tabs={areas.map((area) => ({
          id: area.id,
          label: area.label,
          description: area.description,
          icon: area.icon,
          count: areaCount(area),
        }))}
        activeTab={selectedArea.id}
        onTabChange={handleAreaChange}
        label={label}
        idPrefix={INVENTORY_ADMIN_AREA_ID_PREFIX}
      />

      {(selectedArea.destinations.length > 1 || !activeDestination) && (
        <AdminHubLinkRow
          links={selectedArea.destinations}
          activeId={activeDestination?.id}
          label={`${selectedArea.label} pages`}
          attentionCounts={attentionCounts}
        />
      )}
    </AdminHubNavCard>
  );
};

export default InventoryAdminNav;
