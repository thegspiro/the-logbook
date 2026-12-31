import toast from 'react-hot-toast';
import { isStationDevice } from './stationDevice';

export const NO_FILES_AT_STATIONS =
  'Files are not opened or saved at a shared station. Use your own phone or computer.';

/**
 * SEC: a saved file stays on the screen's computer after its member signs out,
 * where the next person can open it. True, after telling the member, when the
 * caller must not make one.
 */
export function refuseFileAtStation(): boolean {
  if (!isStationDevice()) return false;
  toast.error(NO_FILES_AT_STATIONS);
  return true;
}

/**
 * For a plain link to a file. The server refuses it at a station, and following
 * it would leave a full-screen browser on an error page with no way back.
 */
export function keepFileOffStation(event: { preventDefault: () => void }): void {
  if (refuseFileAtStation()) event.preventDefault();
}
