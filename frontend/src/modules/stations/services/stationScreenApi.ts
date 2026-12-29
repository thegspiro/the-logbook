/**
 * What a shared station's own screen asks the server, signed out or in use.
 *
 * Apart from the rest of the stations API because the sign-in store and the
 * idle timer import it, so every visit downloads this file.
 */
import api from '../../../services/apiClient';
import { BACKGROUND_REQUEST_CONFIG } from '../../../utils/backgroundRequest';
import type { SessionSettings } from '../../../types/auth';
import type { DeviceStatus, OpenedStation, SetupCode, SetupStatus, SignInCode } from '../types';

export const stationDeviceService = {
  async startSetup(): Promise<SetupCode> {
    return (await api.post<SetupCode>('/station-device/setup')).data;
  },

  async checkSetup(): Promise<SetupStatus> {
    return (await api.post<SetupStatus>('/station-device/setup/check')).data;
  },

  async status(): Promise<DeviceStatus> {
    return (await api.get<DeviceStatus>('/station-device/status')).data;
  },

  async newSignInCode(): Promise<SignInCode> {
    return (await api.post<SignInCode>('/station-device/sign-in-code')).data;
  },

  async cancel(): Promise<void> {
    await api.post('/station-device/cancel');
  },

  /** Collect the approved sign-in. Works once; sets the session cookies. */
  async open(): Promise<OpenedStation> {
    return (await api.post<OpenedStation>('/station-device/open')).data;
  },
};

/** Keep the page a member is on. Sent by the idle warning, so never activity. */
export async function saveReturnPoint(path: string): Promise<void> {
  await api.put('/station-session/return-point', { path }, BACKGROUND_REQUEST_CONFIG);
}

/**
 * Ask whether this session is still open. The API client signs the browser out
 * on the answer that it is not. Sent on a timer, so never activity.
 */
export async function checkStationSession(): Promise<SessionSettings> {
  return (await api.get<SessionSettings>('/auth/session-settings', BACKGROUND_REQUEST_CONFIG)).data;
}
