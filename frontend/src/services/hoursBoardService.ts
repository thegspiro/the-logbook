/**
 * The hours board and its settings. The board names members and their
 * figures only — no contact details — but it must reflect a settings change
 * at once, so `/hours-board` is kept out of the API cache (`apiCache.ts`).
 */

import api from './apiClient';
import type { HoursBoard, HoursBoardOptions, HoursBoardSettings } from '../types/hoursBoard';

export const hoursBoardService = {
  async getStatus(): Promise<{ enabled: boolean }> {
    const response = await api.get<{ enabled: boolean }>('/hours-board/status');
    return response.data;
  },

  /** `start` is the first day of a period (YYYY-MM-DD); omitted, the current one. */
  async getBoard(start?: string): Promise<HoursBoard> {
    const response = await api.get<HoursBoard>('/hours-board', start ? { params: { start } } : {});
    return response.data;
  },

  async getSettings(): Promise<HoursBoardSettings> {
    const response = await api.get<HoursBoardSettings>('/hours-board/settings');
    return response.data;
  },

  async updateSettings(settings: HoursBoardSettings): Promise<HoursBoardSettings> {
    const response = await api.put<HoursBoardSettings>('/hours-board/settings', settings);
    return response.data;
  },

  async getOptions(): Promise<HoursBoardOptions> {
    const response = await api.get<HoursBoardOptions>('/hours-board/options');
    return response.data;
  },
};
