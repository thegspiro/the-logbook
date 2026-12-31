/**
 * The two station calls every visit downloads, since the sign-in store and the
 * idle timer import them. The rest of the stations API is in `api`.
 */
import api from '../../../services/apiClient';
import { BACKGROUND_REQUEST_CONFIG } from '../../../utils/backgroundRequest';
import type { OpenedStation } from '../types';

/** Collect the approved sign-in. Works once; sets the session cookies. */
export async function openStation(): Promise<OpenedStation> {
  return (await api.post<OpenedStation>('/station-device/open')).data;
}

/** Keep the page a member is on. Sent by the idle warning, so never activity. */
export async function saveReturnPoint(path: string): Promise<void> {
  await api.put('/station-session/return-point', { path }, BACKGROUND_REQUEST_CONFIG);
}
