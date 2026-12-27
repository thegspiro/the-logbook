/**
 * One outreach request on a page of its own, at /events/admin/requests/:requestId.
 *
 * Owner decision, 2026-11-21: a request opens as a page rather than a side
 * panel over the board, so it can be linked from a coordinator's email,
 * bookmarked, refreshed into and left with the back button. The board and the
 * page are one component (EventRequestsTab) so the two cannot drift apart.
 *
 * The page keeps the Events Administration header and the Community Outreach
 * page row with Outreach Requests selected, but not the hub's numbers,
 * attention count or area tabs, which are about the whole module and not this
 * request (owner decisions, 2026-11-26 and 2026-12-26).
 */

import React, { useState } from 'react';
import { useParams } from 'react-router';
import EventRequestsTab from './EventRequestsTab';
import AdminPageHeader from '../components/admin/AdminPageHeader';
import AdminHubLinkRow from '../components/admin/AdminHubLinkRow';
import AdminHubNavCard from '../components/admin/AdminHubNavCard';
import { useAuthStore } from '../stores/authStore';
import {
  EVENTS_ADMIN_AREAS,
  EVENTS_ADMIN_DESCRIPTION,
  EVENTS_ADMIN_PATH,
  EVENTS_ADMIN_TAB_PERMISSIONS,
  EVENTS_ADMIN_TITLE,
} from './eventsAdminTabs';
import { REQUEST_BOARD_PATH } from './event-requests/requestInbox';

/**
 * The Community Outreach area's pages, as links into the hub. Derived from the
 * hub's own list so a page added to the area appears here too.
 */
const OUTREACH_PAGES = (EVENTS_ADMIN_AREAS.find((area) => area.id === 'outreach')?.destinations ?? []).map(
  ({ id, label, description, icon }) => ({
    id,
    label,
    hint: description,
    icon,
    path: `${EVENTS_ADMIN_PATH}?tab=${id}`,
    permission: EVENTS_ADMIN_TAB_PERMISSIONS[id],
  })
);

const REQUESTS_PAGE = OUTREACH_PAGES.find((page) => page.path === REQUEST_BOARD_PATH);

const EventRequestPage: React.FC = () => {
  const { requestId } = useParams<{ requestId: string }>();
  const checkPermission = useAuthStore((state) => state.checkPermission);
  // The row hides a page whose gate the viewer does not hold, as the hub does.
  const links = OUTREACH_PAGES.filter(({ permission }) => !permission || checkPermission(permission));
  const [requestTitle, setRequestTitle] = useState<string | null>(null);

  // Explicit, because the URL cannot describe this trail: `/events/admin/requests`
  // is not a route, so a generated crumb for it would be plain text rather than
  // the way back to the board.
  const trail = [
    { label: 'Events', path: '/events' },
    { label: EVENTS_ADMIN_TITLE, path: EVENTS_ADMIN_PATH },
    { label: 'Outreach Requests', path: REQUEST_BOARD_PATH },
    { label: requestTitle || 'Request' },
  ];

  return (
    <div className="mx-auto max-w-7xl pt-6 sm:pt-8">
      <AdminPageHeader
        title={EVENTS_ADMIN_TITLE}
        description={EVENTS_ADMIN_DESCRIPTION}
        breadcrumbs={trail}
        className="mb-3"
      />
      <AdminHubNavCard current={REQUESTS_PAGE && { label: REQUESTS_PAGE.label, hint: REQUESTS_PAGE.hint }}>
        <AdminHubLinkRow links={links} activeId={REQUESTS_PAGE?.id} label="Community Outreach pages" />
      </AdminHubNavCard>
      {/* Keyed by the request: moving to another request (the back button,
          a link) otherwise reused the page, keeping a comment, schedule or
          postpone details typed for the first one and showing whichever
          request answered last (EV2-54). */}
      <EventRequestsTab key={requestId} requestId={requestId} onRequestTitle={setRequestTitle} />
    </div>
  );
};

export default EventRequestPage;
