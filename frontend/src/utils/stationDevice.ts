/**
 * Whether this browser is the screen of a shared station.
 *
 * Only decides which signed-out screen to show: the station's QR code rather
 * than the sign-in form. It is not a credential and grants nothing; what makes
 * the screen a station is an httpOnly cookie the page cannot read.
 */
import { loadPage } from './browserNavigation';

/** Written by the station screen: see `modules/stations/setStationDevice`. */
export const STATION_DEVICE_KEY = 'station_device';

export const STATION_PATH = '/station';

export function isStationDevice(): boolean {
  try {
    return localStorage.getItem(STATION_DEVICE_KEY) === '1';
  } catch {
    return false;
  }
}

/**
 * SEC: becoming a station ends the session of whoever was using this browser,
 * but a tab they left open would keep showing the records already in it. The
 * page is emptied as well as reloaded, because a form with unsaved changes can
 * have the browser ask before leaving and be told to stay. A storage event
 * reaches every tab but the one that made the change.
 */
window.addEventListener('storage', ({ key, newValue }) => {
  if (key === STATION_DEVICE_KEY && newValue) {
    document.body.replaceChildren();
    loadPage(STATION_PATH);
  }
});

/** Where a signed-out visitor to this browser belongs. */
export function signedOutPath(): string {
  return isStationDevice() ? STATION_PATH : '/login';
}
