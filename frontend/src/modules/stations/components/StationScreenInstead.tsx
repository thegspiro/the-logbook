import React from 'react';
import { Navigate } from 'react-router';
import { STATION_PATH, isStationDevice } from '../../../utils/stationDevice';

/**
 * Around the sign-in page. Every way of being signed out ends at `/login`, and
 * a station's screen belongs at its QR code instead.
 */
export const StationScreenInstead: React.FC<{ children: React.ReactNode }> = ({ children }) =>
  isStationDevice() ? <Navigate to={STATION_PATH} replace /> : <>{children}</>;
