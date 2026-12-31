/** The Retired mark on a Life member who has stepped away. */

import api from './apiClient';

export interface RetirementChange {
  user_id: string;
  retired_on: string | null;
  no_longer_rides: boolean;
  compliance_exempt: boolean;
  email_sent: boolean;
  shifts_released: number;
}

export const memberRetirementService = {
  async retire(userId: string, retiredOn: string): Promise<RetirementChange> {
    const response = await api.post<RetirementChange>(`/users/${userId}/retirement`, { retired_on: retiredOn });
    return response.data;
  },

  async bringBack(userId: string): Promise<RetirementChange> {
    const response = await api.delete<RetirementChange>(`/users/${userId}/retirement`);
    return response.data;
  },
};
