/**
 * Shared stations API.
 *
 * Uses the global axios instance (withCredentials and CSRF already set up).
 * Four callers share this file, as they share the backend's one router: the
 * office managing stations, the signed-out screen, the member's phone, and a
 * member signed in at a station. `sessionApi` holds the one call that the app
 * downloads on every visit.
 */
import api from '../../../services/apiClient';
import { asArray } from '../../../utils/asArray';
import { BACKGROUND_REQUEST_CONFIG } from '../../../utils/backgroundRequest';
import type { SessionSettings } from '../../../types/auth';
import type { PasskeyAssertion, PasskeyRequestOptions } from '../../../utils/passkeys';
import type {
  ClaimedStation,
  DeviceStatus,
  MyStationPin,
  OpenedStation,
  RoomCheckIn,
  SetupCode,
  SetupStatus,
  SignInCode,
  Station,
  StationArea,
  StationCreate,
  StationSession,
  StationUpdate,
} from '../types';

/** `background` when a timer asks rather than the member, so it never counts as activity. */
interface PollOptions {
  background?: boolean;
}
const pollConfig = ({ background = false }: PollOptions) => (background ? BACKGROUND_REQUEST_CONFIG : undefined);

export const stationService = {
  async list(options: PollOptions = {}): Promise<Station[]> {
    return asArray((await api.get<Station[]>('/stations', pollConfig(options))).data);
  },

  async listAreas(options: PollOptions = {}): Promise<StationArea[]> {
    return asArray((await api.get<StationArea[]>('/stations/areas', pollConfig(options))).data);
  },

  async register(data: StationCreate): Promise<Station> {
    return (await api.post<Station>('/stations', data)).data;
  },

  async update(id: string, data: StationUpdate): Promise<Station> {
    return (await api.patch<Station>(`/stations/${id}`, data)).data;
  },

  /** Move a station to the screen showing `setupCode`. */
  async connect(id: string, setupCode: string): Promise<Station> {
    return (await api.post<Station>(`/stations/${id}/connect`, { setup_code: setupCode })).data;
  },

  async turnOff(id: string): Promise<Station> {
    return (await api.post<Station>(`/stations/${id}/turn-off`)).data;
  },

  async turnOn(id: string): Promise<Station> {
    return (await api.post<Station>(`/stations/${id}/turn-on`)).data;
  },

  async remove(id: string): Promise<void> {
    await api.delete(`/stations/${id}`);
  },
};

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

  /** The events open for check-in in the station's room now. */
  async roomCheckIn(): Promise<RoomCheckIn> {
    return (await api.get<RoomCheckIn>('/station-device/check-in')).data;
  },

  async newSignInCode(): Promise<SignInCode> {
    return (await api.post<SignInCode>('/station-device/sign-in-code')).data;
  },

  /** Collect the approved sign-in. Works once; sets the session cookies. */
  async open(): Promise<OpenedStation> {
    return (await api.post<OpenedStation>('/station-device/open')).data;
  },

  /** The same, for a member who shows their card and enters their PIN instead. */
  async openWithCard(card: string, pin: string): Promise<OpenedStation> {
    return (await api.post<OpenedStation>('/station-device/card-sign-in', { card, pin })).data;
  },

  async cancel(): Promise<void> {
    await api.post('/station-device/cancel');
  },
};

export const stationSignInService = {
  async claim(code: string): Promise<ClaimedStation> {
    return (await api.post<ClaimedStation>('/station-sign-in/claim', { code })).data;
  },

  async claimed(): Promise<ClaimedStation> {
    return (await api.get<ClaimedStation>('/station-sign-in/claim')).data;
  },

  async passkeyOptions(): Promise<PasskeyRequestOptions> {
    return (await api.post<PasskeyRequestOptions>('/station-sign-in/passkey-options')).data;
  },

  async approve(proof: {
    password?: string;
    code?: string;
    passkey_credential?: PasskeyAssertion;
  }): Promise<ClaimedStation> {
    return (await api.post<ClaimedStation>('/station-sign-in/approve', proof)).data;
  },

  async sessions(options: PollOptions = {}): Promise<StationSession[]> {
    return asArray((await api.get<StationSession[]>('/station-sign-in/sessions', pollConfig(options))).data);
  },

  async endSession(id: string): Promise<void> {
    await api.delete(`/station-sign-in/sessions/${id}`);
  },

  async pin(): Promise<MyStationPin> {
    return (await api.get<MyStationPin>('/station-sign-in/pin')).data;
  },

  async setPin(pin: string): Promise<MyStationPin> {
    return (await api.put<MyStationPin>('/station-sign-in/pin', { pin })).data;
  },

  async removePin(): Promise<void> {
    await api.delete('/station-sign-in/pin');
  },
};

/**
 * Ask whether this session is still open. The API client signs the browser out
 * on the answer that it is not. Sent on a timer, so never activity.
 */
export async function checkStationSession(): Promise<SessionSettings> {
  return (await api.get<SessionSettings>('/auth/session-settings', BACKGROUND_REQUEST_CONFIG)).data;
}
