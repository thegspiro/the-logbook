import React, { useMemo } from 'react';
import { isStationPage } from '../../modules/stations/stationPages';
import { useAuthStore } from '../../stores/authStore';
import { EVENTS_NAV_ITEMS } from '../layout/eventsNavigation';
import { SectionPageHeader } from '../layout/SectionPageHeader';
import type { PageHeaderProps } from '../layout/SectionPageHeader';

/**
 * The header every Events page shares — `SectionPageHeader` with the Events
 * sections. An event's own pages (detail, edit, monitoring, analytics, QR
 * code) sit under `/events/…`, so the strip marks Events and the trail starts
 * there.
 */
export const EventsPageHeader: React.FC<PageHeaderProps> = (props) => {
  const areas = useAuthStore((s) => s.user?.station?.areas);
  const sections = useMemo(
    () => (areas ? EVENTS_NAV_ITEMS.filter(({ path }) => isStationPage(areas, path)) : EVENTS_NAV_ITEMS),
    [areas]
  );
  return <SectionPageHeader {...props} sections={sections} stripLabel="Events sections" />;
};

export default EventsPageHeader;
