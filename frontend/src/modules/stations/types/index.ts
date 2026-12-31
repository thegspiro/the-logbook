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
  /** Whether members can also sign in here with their ID card and PIN. */
  card_sign_in: boolean;
  /** Whether the waiting screen also shows its room's event check-in. */
  show_check_in: boolean;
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
  card_sign_in: boolean;
  show_check_in: boolean;
}

export interface StationUpdate {
  name: string;
  areas: string[];
  location_id: string | null;
  card_sign_in: boolean;
  show_check_in: boolean;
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
  card_sign_in: boolean;
  show_check_in: boolean;
}

export interface RoomEvent {
  event_id: string;
  event_name: string;
  start_datetime: string;
  end_datetime: string;
  /** Changes every minute. */
  check_in_code: string;
  /** Only for an event whose guests sign themselves in. */
  guest_display_code: string | null;
}

export interface RoomCheckIn {
  events: RoomEvent[];
  /** The department's: nobody is signed in to take it from. */
  timezone: string | null;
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

export interface MyStationPin {
  /** 'off' after five wrong tries at a station; a new PIN turns it on again. */
  state: 'none' | 'on' | 'off';
  set_at: string | null;
  /** False when no station would take a card, so there is no reason to set one. */
  stations_take_cards: boolean;
}

export interface OpenedStation {
  user: CurrentUser;
  /** The page an idle sign-out interrupted, when it was recent enough. */
  return_path: string | null;
}
