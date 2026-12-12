/**
 * The Google Sheets export waits for the server, which bounds the Drive
 * upload itself, rather than giving up at the client's default 30 seconds:
 * a sheet made after the browser stopped waiting would read as a failure,
 * and a retry would make a second one.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mockGet = vi.fn();
const mockPost = vi.fn();

vi.mock('../../../utils/createApiClient', () => ({
  createApiClient: () => ({
    get: (...args: unknown[]) => mockGet(...args) as unknown,
    post: (...args: unknown[]) => mockPost(...args) as unknown,
  }),
}));

import { reportsApiService } from './api';

describe('reportsApiService — Google Sheets', () => {
  beforeEach(() => {
    mockGet.mockReset();
    mockPost.mockReset();
  });

  it('sends the report without the PDF-only flag and waits for the server', async () => {
    const created = {
      file_id: '1SheetId_abc',
      url: 'https://docs.google.com/spreadsheets/d/1SheetId_abc/edit',
      row_count: 2,
    };
    mockPost.mockResolvedValue({ data: created });

    await expect(
      reportsApiService.exportToGoogleSheets({ report_type: 'member_roster', signature_lines: true })
    ).resolves.toEqual(created);

    expect(mockPost).toHaveBeenCalledWith(
      '/reports/export/google-sheets',
      { report_type: 'member_roster' },
      { timeout: 0 }
    );
  });

  it('reads the status as a plain yes or no', async () => {
    mockGet.mockResolvedValue({ data: { available: true } });
    await expect(reportsApiService.getGoogleSheetsExportStatus()).resolves.toBe(true);
    expect(mockGet).toHaveBeenCalledWith('/reports/export/google-sheets/status');

    mockGet.mockResolvedValue({ data: {} });
    await expect(reportsApiService.getGoogleSheetsExportStatus()).resolves.toBe(false);
  });
});
