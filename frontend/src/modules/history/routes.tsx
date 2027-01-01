/**
 * History Module Routes
 *
 * Reading published history needs only a signed-in member: the server decides
 * what each caller receives. Writing and configuring are gated here as well
 * as on the API.
 */

import { Suspense } from 'react';
import { Route } from 'react-router';
import { LoadingSpinner } from '../../components/LoadingSpinner';
import { ProtectedRoute } from '../../components/ProtectedRoute';
import { lazyWithRetry } from '../../utils/lazyWithRetry';

const HistoryHomePage = lazyWithRetry(() => import('./pages/HistoryHomePage'));
const HistoryPeoplePage = lazyWithRetry(() => import('./pages/HistoryPeoplePage'));
const HistoryPersonPage = lazyWithRetry(() => import('./pages/HistoryPersonPage'));
const HistoryPersonFormPage = lazyWithRetry(() => import('./pages/HistoryPersonFormPage'));
const HistoryHonorRollPage = lazyWithRetry(() => import('./pages/HistoryHonorRollPage'));
const HistorySettingsPage = lazyWithRetry(() => import('./pages/HistorySettingsPage'));
const HistoryClearanceReviewPage = lazyWithRetry(() => import('./pages/HistoryClearanceReviewPage'));
const HistoryImportListPage = lazyWithRetry(() => import('./pages/HistoryImportListPage'));
const HistoryImportReviewPage = lazyWithRetry(() => import('./pages/HistoryImportReviewPage'));
const HistoryMergePage = lazyWithRetry(() => import('./pages/HistoryMergePage'));
const HistoryMediaGalleryPage = lazyWithRetry(() => import('./pages/HistoryMediaGalleryPage'));
const HistoryMediaUploadPage = lazyWithRetry(() => import('./pages/HistoryMediaUploadPage'));
const HistoryMediaItemPage = lazyWithRetry(() => import('./pages/HistoryMediaItemPage'));
const HistoryMediaEditPage = lazyWithRetry(() => import('./pages/HistoryMediaEditPage'));
const HistoryAlbumsPage = lazyWithRetry(() => import('./pages/HistoryAlbumsPage'));
const HistoryAlbumPage = lazyWithRetry(() => import('./pages/HistoryAlbumPage'));
const HistoryDocumentsPage = lazyWithRetry(() => import('./pages/HistoryDocumentsPage'));
const HistoryDocumentUploadPage = lazyWithRetry(() => import('./pages/HistoryDocumentUploadPage'));
const HistoryDocumentPage = lazyWithRetry(() => import('./pages/HistoryDocumentPage'));
const HistoryDocumentEditPage = lazyWithRetry(() => import('./pages/HistoryDocumentEditPage'));
const HistoryTimelinePage = lazyWithRetry(() => import('./pages/HistoryTimelinePage'));
const HistoryEventsPage = lazyWithRetry(() => import('./pages/HistoryEventsPage'));
const HistoryEventPage = lazyWithRetry(() => import('./pages/HistoryEventPage'));
const HistoryEventFormPage = lazyWithRetry(() => import('./pages/HistoryEventFormPage'));
const HistoryArticlesPage = lazyWithRetry(() => import('./pages/HistoryArticlesPage'));
const HistoryArticlePage = lazyWithRetry(() => import('./pages/HistoryArticlePage'));
const HistoryArticleFormPage = lazyWithRetry(() => import('./pages/HistoryArticleFormPage'));
const HistoryApparatusListPage = lazyWithRetry(() => import('./pages/HistoryApparatusListPage'));
const HistoryApparatusPage = lazyWithRetry(() => import('./pages/HistoryApparatusPage'));
const HistoryApparatusFormPage = lazyWithRetry(() => import('./pages/HistoryApparatusFormPage'));
const HistoryStationListPage = lazyWithRetry(() => import('./pages/HistoryStationListPage'));
const HistoryStationPage = lazyWithRetry(() => import('./pages/HistoryStationPage'));
const HistoryStationFormPage = lazyWithRetry(() => import('./pages/HistoryStationFormPage'));
const HistoryWidgetPage = lazyWithRetry(() => import('./pages/HistoryWidgetPage'));

export function getHistoryRoutes() {
  return (
    <>
      <Route
        path="/history"
        element={
          <ProtectedRoute requiredModule="history" moduleLabel="History">
            <HistoryHomePage />
          </ProtectedRoute>
        }
      />
      <Route
        path="/history/people"
        element={
          <ProtectedRoute requiredModule="history" moduleLabel="History">
            <Suspense fallback={<LoadingSpinner message="Loading member records…" />}>
              <HistoryPeoplePage />
            </Suspense>
          </ProtectedRoute>
        }
      />
      <Route
        path="/history/people/new"
        element={
          <ProtectedRoute requiredPermission="history.manage" requiredModule="history" moduleLabel="History">
            <HistoryPersonFormPage />
          </ProtectedRoute>
        }
      />
      <Route
        path="/history/people/:personId"
        element={
          <ProtectedRoute requiredModule="history" moduleLabel="History">
            <HistoryPersonPage />
          </ProtectedRoute>
        }
      />
      <Route
        path="/history/people/:personId/edit"
        element={
          <ProtectedRoute requiredPermission="history.manage" requiredModule="history" moduleLabel="History">
            <HistoryPersonFormPage />
          </ProtectedRoute>
        }
      />
      <Route
        path="/history/people/:personId/merge"
        element={
          <ProtectedRoute requiredPermission="history.manage" requiredModule="history" moduleLabel="History">
            <HistoryMergePage />
          </ProtectedRoute>
        }
      />
      <Route
        path="/history/media"
        element={
          <ProtectedRoute requiredModule="history" moduleLabel="History">
            <HistoryMediaGalleryPage />
          </ProtectedRoute>
        }
      />
      <Route
        path="/history/media/upload"
        element={
          <ProtectedRoute requiredPermission="history.manage" requiredModule="history" moduleLabel="History">
            <HistoryMediaUploadPage />
          </ProtectedRoute>
        }
      />
      <Route
        path="/history/media/:mediaId"
        element={
          <ProtectedRoute requiredModule="history" moduleLabel="History">
            <HistoryMediaItemPage />
          </ProtectedRoute>
        }
      />
      <Route
        path="/history/media/:mediaId/edit"
        element={
          <ProtectedRoute requiredPermission="history.manage" requiredModule="history" moduleLabel="History">
            <HistoryMediaEditPage />
          </ProtectedRoute>
        }
      />
      <Route
        path="/history/documents"
        element={
          <ProtectedRoute requiredModule="history" moduleLabel="History">
            <HistoryDocumentsPage />
          </ProtectedRoute>
        }
      />
      <Route
        path="/history/documents/upload"
        element={
          <ProtectedRoute requiredPermission="history.manage" requiredModule="history" moduleLabel="History">
            <HistoryDocumentUploadPage />
          </ProtectedRoute>
        }
      />
      <Route
        path="/history/documents/:documentId"
        element={
          <ProtectedRoute requiredModule="history" moduleLabel="History">
            <HistoryDocumentPage />
          </ProtectedRoute>
        }
      />
      <Route
        path="/history/documents/:documentId/edit"
        element={
          <ProtectedRoute requiredPermission="history.manage" requiredModule="history" moduleLabel="History">
            <HistoryDocumentEditPage />
          </ProtectedRoute>
        }
      />
      <Route
        path="/history/timeline"
        element={
          <ProtectedRoute requiredModule="history" moduleLabel="History">
            <HistoryTimelinePage />
          </ProtectedRoute>
        }
      />
      <Route
        path="/history/events"
        element={
          <ProtectedRoute requiredModule="history" moduleLabel="History">
            <HistoryEventsPage />
          </ProtectedRoute>
        }
      />
      <Route
        path="/history/events/new"
        element={
          <ProtectedRoute requiredPermission="history.manage" requiredModule="history" moduleLabel="History">
            <HistoryEventFormPage />
          </ProtectedRoute>
        }
      />
      <Route
        path="/history/events/:eventId"
        element={
          <ProtectedRoute requiredModule="history" moduleLabel="History">
            <HistoryEventPage />
          </ProtectedRoute>
        }
      />
      <Route
        path="/history/events/:eventId/edit"
        element={
          <ProtectedRoute requiredPermission="history.manage" requiredModule="history" moduleLabel="History">
            <HistoryEventFormPage />
          </ProtectedRoute>
        }
      />
      <Route
        path="/history/articles"
        element={
          <ProtectedRoute requiredModule="history" moduleLabel="History">
            <HistoryArticlesPage />
          </ProtectedRoute>
        }
      />
      <Route
        path="/history/articles/new"
        element={
          <ProtectedRoute requiredPermission="history.manage" requiredModule="history" moduleLabel="History">
            <HistoryArticleFormPage />
          </ProtectedRoute>
        }
      />
      <Route
        path="/history/articles/:articleId"
        element={
          <ProtectedRoute requiredModule="history" moduleLabel="History">
            <HistoryArticlePage />
          </ProtectedRoute>
        }
      />
      <Route
        path="/history/articles/:articleId/edit"
        element={
          <ProtectedRoute requiredPermission="history.manage" requiredModule="history" moduleLabel="History">
            <HistoryArticleFormPage />
          </ProtectedRoute>
        }
      />
      <Route
        path="/history/apparatus"
        element={
          <ProtectedRoute requiredModule="history" moduleLabel="History">
            <HistoryApparatusListPage />
          </ProtectedRoute>
        }
      />
      <Route
        path="/history/apparatus/new"
        element={
          <ProtectedRoute requiredPermission="history.manage" requiredModule="history" moduleLabel="History">
            <HistoryApparatusFormPage />
          </ProtectedRoute>
        }
      />
      <Route
        path="/history/apparatus/:apparatusId"
        element={
          <ProtectedRoute requiredModule="history" moduleLabel="History">
            <HistoryApparatusPage />
          </ProtectedRoute>
        }
      />
      <Route
        path="/history/apparatus/:apparatusId/edit"
        element={
          <ProtectedRoute requiredPermission="history.manage" requiredModule="history" moduleLabel="History">
            <HistoryApparatusFormPage />
          </ProtectedRoute>
        }
      />
      <Route
        path="/history/stations"
        element={
          <ProtectedRoute requiredModule="history" moduleLabel="History">
            <HistoryStationListPage />
          </ProtectedRoute>
        }
      />
      <Route
        path="/history/stations/new"
        element={
          <ProtectedRoute requiredPermission="history.manage" requiredModule="history" moduleLabel="History">
            <HistoryStationFormPage />
          </ProtectedRoute>
        }
      />
      <Route
        path="/history/stations/:stationId"
        element={
          <ProtectedRoute requiredModule="history" moduleLabel="History">
            <HistoryStationPage />
          </ProtectedRoute>
        }
      />
      <Route
        path="/history/stations/:stationId/edit"
        element={
          <ProtectedRoute requiredPermission="history.manage" requiredModule="history" moduleLabel="History">
            <HistoryStationFormPage />
          </ProtectedRoute>
        }
      />
      <Route
        path="/history/albums"
        element={
          <ProtectedRoute requiredModule="history" moduleLabel="History">
            <HistoryAlbumsPage />
          </ProtectedRoute>
        }
      />
      <Route
        path="/history/albums/:albumId"
        element={
          <ProtectedRoute requiredModule="history" moduleLabel="History">
            <HistoryAlbumPage />
          </ProtectedRoute>
        }
      />
      <Route
        path="/history/import"
        element={
          <ProtectedRoute requiredPermission="history.manage" requiredModule="history" moduleLabel="History">
            <HistoryImportListPage />
          </ProtectedRoute>
        }
      />
      <Route
        path="/history/import/:importId"
        element={
          <ProtectedRoute requiredPermission="history.manage" requiredModule="history" moduleLabel="History">
            <HistoryImportReviewPage />
          </ProtectedRoute>
        }
      />
      <Route
        path="/history/honor-roll"
        element={
          <ProtectedRoute requiredModule="history" moduleLabel="History">
            <HistoryHonorRollPage />
          </ProtectedRoute>
        }
      />
      <Route
        path="/history/clearance/:requestId"
        element={
          <ProtectedRoute requiredModule="history" moduleLabel="History">
            <HistoryClearanceReviewPage />
          </ProtectedRoute>
        }
      />
      <Route
        path="/history/settings"
        element={
          <ProtectedRoute
            requiredAnyPermission={['history.manage', 'settings.manage']}
            requiredModule="history"
            moduleLabel="History"
          >
            <HistorySettingsPage />
          </ProtectedRoute>
        }
      />
    </>
  );
}

/**
 * The "Today in history" widget, the one History page another site may frame
 * (see the /embed/history/ locations in the nginx configs). Public: its secret
 * link is its only credential.
 */
export function getHistoryPublicRoutes() {
  return (
    <Route
      path="/embed/history/:token"
      element={
        <Suspense fallback={null}>
          <HistoryWidgetPage />
        </Suspense>
      }
    />
  );
}
