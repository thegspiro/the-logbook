import React from 'react';
import { useNavigate } from 'react-router';
import AdminHubCardTabs from '../../../components/admin/AdminHubCardTabs';
import AdminHubLinkRow from '../../../components/admin/AdminHubLinkRow';
import AdminHubNavCard from '../../../components/admin/AdminHubNavCard';
import type { ResolvedSchedulingAdminArea, SchedulingAdminAreaId } from './schedulingAdminAreas';

/**
 * Scheduling Administration's two-level navigation, drawn the way Training and
 * Inventory Administration draw theirs: a row of areas above a row of the
 * area's pages, with a line naming the open page and what it is for.
 *
 * This mirrors `InventoryAdminNav` without its attention badges. Scheduling's
 * attention items all link to the member schedule at `/scheduling`, never to a
 * page in this strip, so a per-page count would always read zero.
 *
 * The pages are links rather than tabs, because each is its own route — and
 * the checklist pages open Inventory's own screens, which a tab cannot
 * honestly promise. Those carry an arrow saying so.
 */

/** Matches the id prefix `SchedulingAdminLayout` renders its panel under. */
export const SCHEDULING_ADMIN_AREA_ID_PREFIX = 'scheduling-admin-area';

interface SchedulingAdminNavProps {
  areas: ResolvedSchedulingAdminArea[];
  /** The area the URL is in. */
  activeAreaId: SchedulingAdminAreaId;
  /**
   * The area whose pages are shown. Usually the URL's, but an area whose every
   * page opens outside the header (On the Shift) cannot be navigated to, so
   * choosing it only selects it. Held by the layout, which labels its panel
   * by it.
   */
  selectedAreaId: SchedulingAdminAreaId;
  onSelectArea: (area: SchedulingAdminAreaId) => void;
  /** The page the URL is, or null for a path no destination names. */
  activeDestinationId: string | null;
}

export const SchedulingAdminNav: React.FC<SchedulingAdminNavProps> = ({
  areas,
  activeAreaId,
  activeDestinationId,
  selectedAreaId,
  onSelectArea,
}) => {
  const navigate = useNavigate();

  const selectedArea = areas.find((area) => area.id === selectedAreaId) ?? areas[0];
  if (!selectedArea) return null;

  const activeDestination =
    selectedArea.id === activeAreaId
      ? selectedArea.destinations.find((destination) => destination.id === activeDestinationId)
      : undefined;

  const handleAreaChange = (areaId: SchedulingAdminAreaId) => {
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
      <AdminHubCardTabs<SchedulingAdminAreaId>
        tabs={areas.map((area) => ({
          id: area.id,
          label: area.label,
          description: area.description,
          icon: area.icon,
        }))}
        activeTab={selectedArea.id}
        onTabChange={handleAreaChange}
        label="Scheduling admin areas"
        idPrefix={SCHEDULING_ADMIN_AREA_ID_PREFIX}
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

export default SchedulingAdminNav;
