import { STATION_DEVICE_KEY } from '../../utils/stationDevice';

/**
 * Record whether this browser is the screen of a shared station.
 *
 * Apart from the reader in `utils/stationDevice`, which every page loads: only
 * the station screen writes this. Setting it also clears the other tabs.
 */
export function setStationDevice(station: boolean): void {
  try {
    if (station) localStorage.setItem(STATION_DEVICE_KEY, '1');
    else localStorage.removeItem(STATION_DEVICE_KEY);
  } catch {
    // Storage unavailable: the sign-in form shows, and the station page is
    // still reached by its address.
  }
}
