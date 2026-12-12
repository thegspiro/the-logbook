/**
 * QR Code Analytics Service
 *
 * Tracks and analyzes QR code check-in metrics including:
 * - Scan rates
 * - Check-in success rates
 * - Time-to-check-in
 * - Device types
 * - Error rates
 *
 * Events are persisted to the backend API and metrics are fetched from there.
 * A local buffer is kept for immediate UI responsiveness.
 */

import { analyticsApiService, type AnalyticsMetrics } from './api';

export interface QRCodeMetrics {
  totalScans: number;
  successfulCheckIns: number;
  failedCheckIns: number;
  successRate: number;
  avgTimeToCheckIn: number; // seconds
  deviceBreakdown: {
    mobile: number;
    desktop: number;
    tablet: number;
    unknown: number;
  };
  errorBreakdown: Record<string, number>;
  hourlyActivity: Array<{ hour: number; count: number }>;
  checkInTrends: Array<{ time: Date; count: number }>;
}

function mapApiMetrics(data: AnalyticsMetrics): QRCodeMetrics {
  return {
    totalScans: data.total_scans,
    successfulCheckIns: data.successful_check_ins,
    failedCheckIns: data.failed_check_ins,
    successRate: data.success_rate,
    avgTimeToCheckIn: data.avg_time_to_check_in,
    deviceBreakdown: {
      mobile: data.device_breakdown?.mobile || 0,
      desktop: data.device_breakdown?.desktop || 0,
      tablet: data.device_breakdown?.tablet || 0,
      unknown: data.device_breakdown?.unknown || 0,
    },
    errorBreakdown: data.error_breakdown || {},
    hourlyActivity: data.hourly_activity || Array.from({ length: 24 }, (_, hour) => ({ hour, count: 0 })),
    checkInTrends: [],
  };
}

class AnalyticsService {
  /**
   * Get metrics for a specific event (from backend)
   */
  async getEventMetrics(eventId: string): Promise<QRCodeMetrics> {
    // A failure is the caller's to show. Answering zeros made a refused or
    // failed load read as "no scans, no errors" with nothing to say otherwise.
    const data = await analyticsApiService.getMetrics(eventId);
    return mapApiMetrics(data);
  }

  /**
   * Get overall platform metrics (from backend)
   */
  async getOverallMetrics(): Promise<QRCodeMetrics> {
    const data = await analyticsApiService.getMetrics();
    return mapApiMetrics(data);
  }

  /**
   * Export analytics data (from backend)
   */
  async exportAnalytics(eventId?: string): Promise<string> {
    // Rethrown: a stand-in body was saved as if it were the export.
    return analyticsApiService.exportAnalytics(eventId);
  }
}

// Export singleton
export const analyticsService = new AnalyticsService();
