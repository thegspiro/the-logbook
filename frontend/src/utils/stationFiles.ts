import toast from 'react-hot-toast';
import { isStationDevice } from './stationDevice';

export const NO_FILES_AT_STATIONS = 'Files are not saved at a shared station. Use your own phone or computer.';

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
