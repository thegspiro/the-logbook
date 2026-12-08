/**
 * Events Module Routes
 *
 * This function returns route elements for the events module.
 * To disable the events module, simply remove or comment out
 * the call to this function in App.tsx.
 */

import React, { Suspense } from 'react';
import { Route, Navigate } from 'react-router';
import { ProtectedRoute } from '../../components/ProtectedRoute';
import { lazyWithRetry } from '../../utils/lazyWithRetry';

// Lazy-loaded pages
const EventsPage = lazyWithRetry(() => import('../../pages/EventsPage').then((m) => ({ default: m.EventsPage })));
const EventDetailPage = lazyWithRetry(() =>
  import('../../pages/EventDetailPage').then((m) => ({
    default: m.EventDetailRoute,
  }))
);
const EventQRCodePage = lazyWithRetry(() => import('../../pages/EventQRCodePage'));
const EventSelfCheckInPage = lazyWithRetry(() => import('../../pages/EventSelfCheckInPage'));
const GuestCheckInPage = lazyWithRetry(() => import('../../pages/GuestCheckInPage'));
const EventRequestPage = lazyWithRetry(() => import('../../pages/EventRequestPage'));
const CrrActivitiesPage = lazyWithRetry(() => import('../../pages/crr/CrrActivitiesPage'));
const YouthFiresetterCasesPage = lazyWithRetry(() => import('../../pages/youth-firesetter/YouthFiresetterCasesPage'));
const EventsAdminHub = lazyWithRetry(() =>
  import('../../pages/EventsAdminHub').then((m) => ({ default: m.EventsAdminHub }))
);
const CommunityEngagementPrintPage = lazyWithRetry(
  () => import('../../pages/community-engagement/CommunityEngagementPrintPage')
);
const EventEditPage = lazyWithRetry(() =>
  import('../../pages/EventEditPage').then((m) => ({ default: m.EventEditPage }))
);
const EventCheckInMonitoringPage = lazyWithRetry(() => import('../../pages/EventCheckInMonitoringPage'));
const AnalyticsDashboardPage = lazyWithRetry(() => import('../../pages/AnalyticsDashboardPage'));
const EventAnalyticsPage = lazyWithRetry(() =>
  import('../../pages/EventAnalyticsPage').then((m) => ({
    default: m.EventAnalyticsPage,
  }))
);
const AttendanceRequestsPage = lazyWithRetry(() => import('../../pages/AttendanceRequestsPage'));
const EventTemplatesPage = lazyWithRetry(() =>
  import('../../pages/EventTemplatesPage').then((m) => ({
    default: m.EventTemplatesPage,
  }))
);

export const getEventsRoutes = () => {
  return (
    <React.Fragment>
      {/* Events Module - Member-facing */}
      <Route
        path="/events"
        element={
          <Suspense fallback={null}>
            <EventsPage />
          </Suspense>
        }
      />
      {/* Any member: the list is scoped by the server to the events they
          organize, so a permission gate here would lock out the organizers
          who hold no events.manage. */}
      <Route
        path="/events/attendance-requests"
        element={
          <Suspense fallback={null}>
            <AttendanceRequestsPage />
          </Suspense>
        }
      />
      <Route
        path="/events/:id"
        element={
          <Suspense fallback={null}>
            <EventDetailPage />
          </Suspense>
        }
      />
      <Route
        path="/events/:id/qr-code"
        element={
          <Suspense fallback={null}>
            <EventQRCodePage />
          </Suspense>
        }
      />
      {/* Reached from an event's QR code and forwarded to from a room's NFC
          tag (/locations/:locationId/check-in), so often opened with no
          session. Any member may check in: authentication alone, no
          permission. Stated here rather than left to the layout route, so
          sign-in always returns the member to this event (LOC-37). */}
      <Route
        path="/events/:id/check-in"
        element={
          <Suspense fallback={null}>
            <ProtectedRoute>
              <EventSelfCheckInPage />
            </ProtectedRoute>
          </Suspense>
        }
      />

      {/* Events Module - Template Management */}
      <Route
        path="/events/templates"
        element={
          <ProtectedRoute requiredPermission="events.manage">
            <Suspense fallback={null}>
              <EventTemplatesPage />
            </Suspense>
          </ProtectedRoute>
        }
      />

      {/* Events Module - Attendance Trends Dashboard (#44, #46, #47) */}
      <Route
        path="/events/analytics"
        element={
          <ProtectedRoute requiredPermission="analytics.view">
            <Suspense fallback={null}>
              <EventAnalyticsPage />
            </Suspense>
          </ProtectedRoute>
        }
      />

      {/* CRR activities: the Community Outreach Team records them as well as
          events managers (owner decision, 2026-11-22), so this is a page of
          its own rather than only a tab of the admin hub. */}
      <Route
        path="/events/crr-activities"
        element={
          <ProtectedRoute requiredAnyPermission={['crr.record', 'events.manage']}>
            <Suspense fallback={null}>
              <CrrActivitiesPage />
            </Suspense>
          </ProtectedRoute>
        }
      />
      {/* Juvenile firesetter cases concern children: youth_firesetter.manage
          alone opens them (owner decisions, 2026-11-29), held by the
          interventionists and the Chief, who need not manage events. */}
      <Route
        path="/events/youth-firesetter"
        element={
          <ProtectedRoute requiredPermission="youth_firesetter.manage">
            <Suspense fallback={null}>
              <YouthFiresetterCasesPage />
            </Suspense>
          </ProtectedRoute>
        }
      />

      {/* Events Module - Admin Hub */}
      <Route
        path="/events/admin"
        element={
          <ProtectedRoute requiredPermission="events.manage">
            <Suspense fallback={null}>
              <EventsAdminHub />
            </Suspense>
          </ProtectedRoute>
        }
      />

      {/* One outreach request, on its own page (the board is /events/admin?tab=requests) */}
      <Route
        path="/events/admin/requests/:requestId"
        element={
          <ProtectedRoute requiredPermission="events.manage">
            <Suspense fallback={null}>
              <EventRequestPage />
            </Suspense>
          </ProtectedRoute>
        }
      />

      {/* The Outreach Impact report as a printable summary */}
      <Route
        path="/events/admin/community/print"
        element={
          <ProtectedRoute requiredPermission="events.manage">
            <Suspense fallback={null}>
              <CommunityEngagementPrintPage />
            </Suspense>
          </ProtectedRoute>
        }
      />

      {/* Events Module - Per-event admin */}
      <Route
        path="/events/:id/edit"
        element={
          // training.manage reaches the page for Training events only; the
          // page asks the server (can_edit_event) before offering the form.
          <ProtectedRoute requiredAnyPermission={['events.manage', 'training.manage']}>
            <Suspense fallback={null}>
              <EventEditPage />
            </Suspense>
          </ProtectedRoute>
        }
      />
      <Route
        path="/events/:id/monitoring"
        element={
          <ProtectedRoute requiredPermission="events.manage">
            <Suspense fallback={null}>
              <EventCheckInMonitoringPage />
            </Suspense>
          </ProtectedRoute>
        }
      />
      <Route
        path="/events/:id/analytics"
        element={
          <ProtectedRoute requiredPermission="analytics.view">
            <Suspense fallback={null}>
              <AnalyticsDashboardPage />
            </Suspense>
          </ProtectedRoute>
        }
      />

      {/* Events Module - Legacy redirect */}
      <Route path="/events/new" element={<Navigate to="/events/admin?tab=create" replace />} />
    </React.Fragment>
  );
};

const EventRequestStatusPage = lazyWithRetry(() => import('../../pages/EventRequestStatusPage'));

/** Public routes for the events module (no auth required). */
export const getEventsPublicRoutes = () => {
  return (
    <React.Fragment>
      <Route
        path="/event-request/status/:token"
        element={
          <Suspense fallback={null}>
            <EventRequestStatusPage />
          </Suspense>
        }
      />
      {/* Guest sign-in through an event's own guest QR code, for an event held
          where there is no room kiosk. The token is the credential; it names one
          event, so the backend resolves the department without a session. */}
      <Route
        path="/event-guest/:token"
        element={
          <Suspense fallback={null}>
            <GuestCheckInPage />
          </Suspense>
        }
      />
    </React.Fragment>
  );
};
