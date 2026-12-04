/**
 * Link Shortener Module Routes
 *
 * Reading needs `links.view` or `links.manage`; the screens show the writing
 * controls only to `links.manage`, and the API enforces both. The public
 * redirect (`/go/<code>`) is not a route here: the web server hands it to the
 * backend before the app is loaded.
 */

import { Route } from 'react-router';
import { ProtectedRoute } from '../../components/ProtectedRoute';
import { lazyWithRetry } from '../../utils/lazyWithRetry';

const LinksPage = lazyWithRetry(() => import('./pages/LinksPage'));
const LinkStatsPage = lazyWithRetry(() => import('./pages/LinkStatsPage'));

export function getLinksRoutes() {
  return (
    <>
      <Route
        path="/links"
        element={
          <ProtectedRoute
            requiredAnyPermission={['links.view', 'links.manage']}
            requiredModule="links"
            moduleLabel="Short Links"
          >
            <LinksPage />
          </ProtectedRoute>
        }
      />
      <Route
        path="/links/:linkId"
        element={
          <ProtectedRoute
            requiredAnyPermission={['links.view', 'links.manage']}
            requiredModule="links"
            moduleLabel="Short Links"
          >
            <LinkStatsPage />
          </ProtectedRoute>
        }
      />
    </>
  );
}
