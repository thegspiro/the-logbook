/**
 * The one station call every visit downloads, since the idle timer imports it.
 * The rest of the stations API is in `api`.
 */
import api from '../../../services/apiClient';
import { BACKGROUND_REQUEST_CONFIG } from '../../../utils/backgroundRequest';

/** Keep the page a member is on. Sent by the idle warning, so never activity. */
export async function saveReturnPoint(path: string): Promise<void> {
  await api.put('/station-session/return-point', { path }, BACKGROUND_REQUEST_CONFIG);
}
