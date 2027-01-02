/**
 * Another application's database API
 *
 * `/integrations/outside-database`: what the other database holds. Every route
 * requires `integrations.historical_import`.
 *
 * Its own client from the shared factory (cookie credentials, CSRF, refresh).
 * Module clients never pass through the global response cache, so the example
 * rows these responses carry are never cached.
 */

import { createApiClient } from '../../../utils/createApiClient';
import type { OutsideDatabaseOverview, OutsideDatabaseStatus, OutsideTableSample } from '../types/outsideDatabase';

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
};
