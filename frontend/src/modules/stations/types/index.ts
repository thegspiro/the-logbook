/** Mirrors backend/app/schemas/station.py, which is snake_case on the wire. */
import type { CurrentUser } from '../../../types/auth';

export interface StationArea {
  key: string;
  label: string;
  description: string;
  /** False when the department has the area's module switched off. */
  available: boolean;
}

export interface Station {
  id: string;
  name: string;
  areas: string[];
  location_id: string | null;
  location_name: string | null;
  is_active: boolean;
  device_connected: boolean;
  last_seen_at: string | null;
  last_used_at: string | null;
  signed_in_name: string | null;
  signed_in_since: string | null;
}

export interface StationCreate {
  setup_code: string;
  name: string;
  areas: string[];
  location_id?: string | undefined;
}

export interface StationUpdate {
  name: string;
  areas: string[];
  location_id: string | null;
}

export interface SetupCode {
  code: string;
  expires_in: number;
}

export interface SetupStatus {
  state: 'waiting' | 'ready' | 'expired';
  station_name: string | null;
}

export interface DeviceStatus {
  state: 'unregistered' | 'off' | 'waiting' | 'claimed' | 'approved';
  station_name: string | null;
}

export interface SignInCode {
  code: string;
  /** Seconds until the screen should ask for the next one. */
  refresh_in: number;
}

export interface ClaimedStation {
  /** Null when this phone holds no code that can still be approved. */
  station_name: string | null;
}

export interface StationSession {
  id: string;
  station_name: string;
  since: string;
}

export interface OpenedStation {
  user: CurrentUser;
  /** The page an idle sign-out interrupted, when it was recent enough. */
  return_path: string | null;
}
