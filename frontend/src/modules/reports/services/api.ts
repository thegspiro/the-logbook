/**
 * Reports API Service
 *
 * Handles all report generation, saved report management, and export.
 */

import { createApiClient } from '../../../utils/createApiClient';
import { filenameFromContentDisposition, type DownloadedFile } from '../../../utils/fileDownload';
import type {
  AvailableReportsResponse,
  GoogleSheetsExportResult,
  ReportData,
  ReportExportFormat,
  ReportExportSource,
  ReportRequest,
  SavedReportConfig,
  SavedReportCreate,
  SavedReportUpdate,
} from '../types';
import { asArray } from '../../../utils/asArray';

const api = createApiClient();

// ============================================================================
// Report Generation
// ============================================================================

export const reportsApiService = {
  async getAvailableReports(): Promise<AvailableReportsResponse> {
    const response = await api.get<AvailableReportsResponse>('/reports/available');
    return response.data;
  },

  async generateReport(request: ReportRequest): Promise<ReportData> {
    const response = await api.post<ReportData>('/reports/generate', request);
    return response.data;
  },

  /**
   * Download a report as a PDF or CSV the server builds and audits, named as
   * the server names it (the report's title and the department's date).
   */
  async exportReport(
    source: ReportExportSource,
    format: ReportExportFormat,
    fallbackName: string
  ): Promise<DownloadedFile> {
    const response = await api.post<Blob>('/reports/export', { ...source, format }, { responseType: 'blob' });
    const header: unknown = response.headers['content-disposition'];
    return {
      blob: response.data,
      filename: filenameFromContentDisposition(typeof header === 'string' ? header : undefined) ?? fallbackName,
    };
  },

  /** Whether the department has a Google Sheets reports folder connected. */
  async getGoogleSheetsExportStatus(): Promise<boolean> {
    const response = await api.get<{ available: boolean }>('/reports/export/google-sheets/status');
    return response.data.available === true;
  },

  /**
   * Have the server re-run the report and create it as a Google Sheet in the
   * department's Shared Drive. The server audits it; nothing is downloaded.
   */
  async exportToGoogleSheets(source: ReportExportSource): Promise<GoogleSheetsExportResult> {
    // signature_lines belongs to a PDF; the sheet has no page to sign.
    const { signature_lines: _unused, ...report } = source;
    // `timeout: 0` rather than the default 30 seconds: Drive converts the
    // workbook before it answers, and the server bounds that wait itself
    // (40 seconds, inside nginx's 60). Giving up first would report a failure
    // for a sheet that was made, and a retry would make a second one.
    const response = await api.post<GoogleSheetsExportResult>('/reports/export/google-sheets', report, {
      timeout: 0,
    });
    return response.data;
  },
};

// ============================================================================
// Saved / Scheduled Reports
// ============================================================================

export const savedReportsService = {
  async list(): Promise<SavedReportConfig[]> {
    const response = await api.get<SavedReportConfig[]>('/reports/saved');
    return asArray(response.data);
  },

  async create(data: SavedReportCreate): Promise<SavedReportConfig> {
    const response = await api.post<SavedReportConfig>('/reports/saved', data);
    return response.data;
  },

  async update(id: string, data: SavedReportUpdate): Promise<SavedReportConfig> {
    const response = await api.patch<SavedReportConfig>(`/reports/saved/${id}`, data);
    return response.data;
  },

  async delete(id: string): Promise<void> {
    await api.delete(`/reports/saved/${id}`);
  },

  async runNow(id: string): Promise<ReportData> {
    const response = await api.post<ReportData>(`/reports/saved/${id}/run`);
    return response.data;
  },
};
