/**
 * Shared Stations module routes
 *
 * - /admin/stations: registering and managing stations
 * - /station/home: first screen for a member signed in at a station
 * - /station: the station's own screen while nobody is signed in (public)
 * - /station-sign-in: opened on a phone by a station's QR code (public)
 */
import React, { Suspense } from 'react';
import { Route } from 'react-router';
import { ProtectedRoute } from '../../components/ProtectedRoute';
import { lazyWithRetry } from '../../utils/lazyWithRetry';

const StationsAdminPage = lazyWithRetry(() => import('./pages/StationsAdminPage'));
const StationHomePage = lazyWithRetry(() => import('./pages/StationHomePage'));
const StationScreenPage = lazyWithRetry(() => import('./pages/StationScreenPage'));
const StationSignInPage = lazyWithRetry(() => import('./pages/StationSignInPage'));

export const getStationsRoutes = () => (
  <React.Fragment>
    <Route
      path="/admin/stations"
      element={
        <ProtectedRoute requiredPermission="system.manage_stations">
          <Suspense fallback={null}>
            <StationsAdminPage />
          </Suspense>
        </ProtectedRoute>
      }
    />
    <Route
      path="/station/home"
      element={
        <ProtectedRoute>
          <Suspense fallback={null}>
            <StationHomePage />
          </Suspense>
        </ProtectedRoute>
      }
    />
  </React.Fragment>
);

export const getStationsPublicRoutes = () => (
  <React.Fragment>
    <Route path="/station" element={<StationScreenPage />} />
    <Route path="/station-sign-in" element={<StationSignInPage />} />
  </React.Fragment>
);
