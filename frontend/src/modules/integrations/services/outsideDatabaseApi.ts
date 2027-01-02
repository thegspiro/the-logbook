/**
 * Another application's database API
 *
 * `/integrations/outside-database`: what the other database holds, and the
 * hours and event sign-ups brought over from it. Every route requires `integrations.historical_import`.
 *
 * Its own client from the shared factory (cookie credentials, CSRF, refresh).
 * Module clients never pass through the global response cache, so the example
 * rows these responses carry are never cached.
 */

import { createApiClient } from '../../../utils/createApiClient';
import type {
  EventDecision,
  HoursPreview,
  HoursPullResult,
  HoursPullSave,
  HoursPullState,
  OutsideColumnValues,
  OutsideConflictList,
  OutsideDatabaseOverview,
  OutsideDatabaseStatus,
  OutsideTableSample,
  SignupsPullSave,
  SignupsPullState,
  SignupsReading,
} from '../types/outsideDatabase';

const api = createApiClient();

const BASE = '/integrations/outside-database';

// The server gives the other database 15 seconds to answer and 30 for each
// question, so the client waits past that for the server's own explanation.
const LOOK_TIMEOUT_MS = 120_000;

export const outsideDatabaseService = {
  async getStatus(): Promise<OutsideDatabaseStatus> {
    const response = await api.get<OutsideDatabaseStatus>(BASE);
    return response.data;
  },

  async look(): Promise<OutsideDatabaseOverview> {
    const response = await api.post<OutsideDatabaseOverview>(`${BASE}/look`, null, { timeout: LOOK_TIMEOUT_MS });
    return response.data;
  },

  async lookAtTable(table: string): Promise<OutsideTableSample> {
    const response = await api.post<OutsideTableSample>(`${BASE}/look/table`, { table }, { timeout: LOOK_TIMEOUT_MS });
    return response.data;
  },

  async listValues(table: string, column: string): Promise<OutsideColumnValues> {
    const response = await api.post<OutsideColumnValues>(
      `${BASE}/look/values`,
      { table, column },
      { timeout: LOOK_TIMEOUT_MS }
    );
    return response.data;
  },

  async getHours(): Promise<HoursPullState> {
    const response = await api.get<HoursPullState>(`${BASE}/hours`);
    return response.data;
  },

  async previewHours(payload: HoursPullSave): Promise<HoursPreview> {
    const response = await api.post<HoursPreview>(`${BASE}/hours/preview`, payload, { timeout: LOOK_TIMEOUT_MS });
    return response.data;
  },

  async saveHours(payload: HoursPullSave): Promise<HoursPullState> {
    const response = await api.put<HoursPullState>(`${BASE}/hours`, payload);
    return response.data;
  },

  async pullHours(): Promise<HoursPullResult> {
    const response = await api.post<HoursPullResult>(`${BASE}/hours/pull`, null, { timeout: LOOK_TIMEOUT_MS });
    return response.data;
  },

  async setNightly(nightly: boolean): Promise<HoursPullState> {
    const response = await api.put<HoursPullState>(`${BASE}/hours/nightly`, { nightly });
    return response.data;
  },

  async getSignups(): Promise<SignupsPullState> {
    const response = await api.get<SignupsPullState>(`${BASE}/signups`);
    return response.data;
  },

  async previewSignups(payload: SignupsPullSave): Promise<SignupsReading> {
    const response = await api.post<SignupsReading>(`${BASE}/signups/preview`, payload, { timeout: LOOK_TIMEOUT_MS });
    return response.data;
  },

  async saveSignups(payload: SignupsPullSave): Promise<SignupsPullState> {
    const response = await api.put<SignupsPullState>(`${BASE}/signups`, payload);
    return response.data;
  },

  async pullSignups(): Promise<SignupsReading> {
    const response = await api.post<SignupsReading>(`${BASE}/signups/pull`, null, { timeout: LOOK_TIMEOUT_MS });
    return response.data;
  },

  async decideEvent(decision: EventDecision): Promise<SignupsPullState> {
    const response = await api.put<SignupsPullState>(`${BASE}/signups/event`, decision);
    return response.data;
  },

  async setSignupsNightly(nightly: boolean): Promise<SignupsPullState> {
    const response = await api.put<SignupsPullState>(`${BASE}/signups/nightly`, { nightly });
    return response.data;
  },

  async listConflicts(): Promise<OutsideConflictList> {
    const response = await api.get<OutsideConflictList>(`${BASE}/conflicts`);
    return response.data;
  },

  /** Returns what is still open. */
  async settleConflict(conflictId: string, useTheirs: boolean): Promise<OutsideConflictList> {
    const response = await api.post<OutsideConflictList>(`${BASE}/conflicts/${conflictId}/settle`, {
      use_theirs: useTheirs,
    });
    return response.data;
  },
};
