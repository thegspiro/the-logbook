/**
 * Whether this browser is the screen of a shared station.
 *
 * Only decides which signed-out screen to show: the station's QR code rather
 * than the sign-in form. It is not a credential and grants nothing; what makes
 * the screen a station is an httpOnly cookie the page cannot read.
 */
const STATION_DEVICE_KEY = 'station_device';

export const STATION_PATH = '/station';

export function isStationDevice(): boolean {
  try {
    return localStorage.getItem(STATION_DEVICE_KEY) === '1';
  } catch {
    return false;
  }
}

export function setStationDevice(station: boolean): void {
  try {
    if (station) localStorage.setItem(STATION_DEVICE_KEY, '1');
    else localStorage.removeItem(STATION_DEVICE_KEY);
  } catch {
    // Storage unavailable: the sign-in form shows, and the station page is
    // still reached by its address.
  }
}

/** Where a signed-out visitor to this browser belongs. */
export function signedOutPath(): string {
  return isStationDevice() ? STATION_PATH : '/login';
}
