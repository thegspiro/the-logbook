import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

const mockExportReport = vi.fn();
const mockSheetsStatus = vi.fn();
const mockExportToSheets = vi.fn();
const mockSaveFile = vi.fn();
const mockToastError = vi.fn();
const mockToastSuccess = vi.fn();
vi.mock('../services/api', () => ({
  reportsApiService: {
    exportReport: (...args: unknown[]) => mockExportReport(...args) as unknown,
    getGoogleSheetsExportStatus: (...args: unknown[]) => mockSheetsStatus(...args) as unknown,
    exportToGoogleSheets: (...args: unknown[]) => mockExportToSheets(...args) as unknown,
  },
}));
vi.mock('@/utils/fileDownload', () => ({
  saveFile: (...args: unknown[]) => mockSaveFile(...args) as unknown,
}));
vi.mock('react-hot-toast', () => ({
  default: {
    error: (...args: unknown[]) => mockToastError(...args) as unknown,
    success: (...args: unknown[]) => mockToastSuccess(...args) as unknown,
  },
}));

import { ExportControls } from './ExportControls';

const SOURCE = { report_type: 'event_attendance', start_date: '2026-01-01', end_date: '2026-06-30' };

describe('ExportControls', () => {
  beforeEach(() => {
    mockExportReport.mockReset();
    mockExportReport.mockResolvedValue({ blob: new Blob(['x']), filename: 'event_attendance_2026-11-15.csv' });
    mockSheetsStatus.mockReset();
    mockSheetsStatus.mockResolvedValue(false);
    mockExportToSheets.mockReset();
    mockSaveFile.mockReset();
    mockToastError.mockReset();
    mockToastSuccess.mockReset();
  });

  it('asks the server for the format clicked and saves what it sends', async () => {
    const user = userEvent.setup();
    render(<ExportControls reportTitle="Event Attendance" source={SOURCE} />);

    await user.click(screen.getByRole('button', { name: 'CSV' }));

    expect(mockExportReport).toHaveBeenCalledWith(SOURCE, 'csv', 'event_attendance.csv');
    const saved = mockSaveFile.mock.calls[0]?.[0] as { blob: unknown; filename: string } | undefined;
    expect(saved?.blob).toBeInstanceOf(Blob);
    expect(saved?.filename).toBe('event_attendance_2026-11-15.csv');
  });

  it('asks the server for an Excel workbook and saves it under the name the server gives', async () => {
    const user = userEvent.setup();
    mockExportReport.mockResolvedValue({ blob: new Blob(['x']), filename: 'event_attendance_2026-11-15.xlsx' });
    render(<ExportControls reportTitle="Event Attendance" source={SOURCE} />);

    await user.click(screen.getByRole('button', { name: 'Excel' }));

    expect(mockExportReport).toHaveBeenCalledWith(SOURCE, 'xlsx', 'event_attendance.xlsx');
    const saved = mockSaveFile.mock.calls[0]?.[0] as { filename: string } | undefined;
    expect(saved?.filename).toBe('event_attendance_2026-11-15.xlsx');
  });

  it('asks for signature lines on the PDF only when the box is ticked', async () => {
    const user = userEvent.setup();
    render(<ExportControls reportTitle="Event Attendance" source={SOURCE} />);

    await user.click(screen.getByRole('button', { name: 'PDF' }));
    expect(mockExportReport).toHaveBeenLastCalledWith(SOURCE, 'pdf', 'event_attendance.pdf');

    await user.click(screen.getByRole('checkbox', { name: 'Add signature lines to PDF' }));
    await user.click(screen.getByRole('button', { name: 'PDF' }));
    expect(mockExportReport).toHaveBeenLastCalledWith(
      { ...SOURCE, signature_lines: true },
      'pdf',
      'event_attendance.pdf'
    );

    // A CSV has no page to sign.
    await user.click(screen.getByRole('button', { name: 'CSV' }));
    expect(mockExportReport).toHaveBeenLastCalledWith(SOURCE, 'csv', 'event_attendance.csv');
    await user.click(screen.getByRole('button', { name: 'Excel' }));
    expect(mockExportReport).toHaveBeenLastCalledWith(SOURCE, 'xlsx', 'event_attendance.xlsx');
  });

  it('says why when the server refuses, and saves nothing', async () => {
    const user = userEvent.setup();
    mockExportReport.mockRejectedValue(new Error('This report requires the members.view permission'));
    render(<ExportControls reportTitle="Member Roster" source={SOURCE} />);

    await user.click(screen.getByRole('button', { name: 'PDF' }));

    expect(mockToastError).toHaveBeenCalledWith('This report requires the members.view permission');
    expect(mockSaveFile).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'PDF' })).toBeEnabled();
  });

  it('holds every button while one download is in flight', async () => {
    const user = userEvent.setup();
    let finish: (value: unknown) => void = () => undefined;
    mockExportReport.mockReturnValue(
      new Promise((resolve) => {
        finish = resolve;
      })
    );
    render(<ExportControls reportTitle="Event Attendance" source={SOURCE} />);

    await user.click(screen.getByRole('button', { name: 'PDF' }));

    expect(screen.getByRole('button', { name: 'PDF' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'PDF' })).toHaveAttribute('aria-busy', 'true');
    expect(screen.getByRole('button', { name: 'CSV' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Excel' })).toBeDisabled();
    finish({ blob: new Blob(['x']), filename: 'x.pdf' });
    expect(await screen.findByRole('button', { name: 'CSV' })).toBeEnabled();
  });

  it('offers nothing when there is nothing to export or nothing to re-run', () => {
    const { rerender } = render(<ExportControls reportTitle="Event Attendance" source={SOURCE} disabled />);
    expect(screen.getByRole('button', { name: 'CSV' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Excel' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'PDF' })).toBeDisabled();

    rerender(<ExportControls reportTitle="Event Attendance" source={null} />);
    expect(screen.getByRole('button', { name: 'CSV' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Excel' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'PDF' })).toBeDisabled();
  });
});

describe('ExportControls — Google Sheets', () => {
  const SHEET_URL = 'https://docs.google.com/spreadsheets/d/1SheetId_abcdefgh/edit';

  beforeEach(() => {
    mockExportReport.mockReset();
    mockSheetsStatus.mockReset();
    mockSheetsStatus.mockResolvedValue(true);
    mockExportToSheets.mockReset();
    mockExportToSheets.mockResolvedValue({ file_id: '1SheetId_abcdefgh', url: SHEET_URL, row_count: 3 });
    mockSaveFile.mockReset();
    mockToastError.mockReset();
    mockToastSuccess.mockReset();
  });

  it('is not offered when the department has no reports folder', async () => {
    mockSheetsStatus.mockResolvedValue(false);
    render(<ExportControls reportTitle="Event Attendance" source={SOURCE} />);

    await waitFor(() => expect(mockSheetsStatus).toHaveBeenCalled());
    expect(screen.queryByRole('button', { name: 'Google Sheets' })).not.toBeInTheDocument();
  });

  it('is not offered when the status cannot be read', async () => {
    mockSheetsStatus.mockRejectedValue(new Error('offline'));
    render(<ExportControls reportTitle="Event Attendance" source={SOURCE} />);

    await waitFor(() => expect(mockSheetsStatus).toHaveBeenCalled());
    expect(screen.queryByRole('button', { name: 'Google Sheets' })).not.toBeInTheDocument();
    expect(mockToastError).not.toHaveBeenCalled();
  });

  it('sends the report and links to the sheet it made, downloading nothing', async () => {
    const user = userEvent.setup();
    render(<ExportControls reportTitle="Event Attendance" source={SOURCE} />);

    await user.click(await screen.findByRole('button', { name: 'Google Sheets' }));

    expect(mockExportToSheets).toHaveBeenCalledWith(SOURCE);
    const link = await screen.findByRole('link', { name: /Open the sheet/ });
    expect(link).toHaveAttribute('href', SHEET_URL);
    expect(link).toHaveAttribute('target', '_blank');
    expect(link).toHaveAttribute('rel', 'noopener noreferrer');
    expect(mockToastSuccess).toHaveBeenCalledWith("Report saved to the department's Google Drive");
    expect(mockSaveFile).not.toHaveBeenCalled();
  });

  it('links nowhere but a Google Sheets address', async () => {
    const user = userEvent.setup();
    mockExportToSheets.mockResolvedValue({ file_id: 'x', url: 'javascript:alert(1)', row_count: 0 });
    render(<ExportControls reportTitle="Event Attendance" source={SOURCE} />);

    await user.click(await screen.findByRole('button', { name: 'Google Sheets' }));

    await waitFor(() => expect(mockToastSuccess).toHaveBeenCalled());
    expect(screen.queryByRole('link')).not.toBeInTheDocument();
  });

  it('says why when the server refuses', async () => {
    const user = userEvent.setup();
    mockExportToSheets.mockRejectedValue(new Error('Google Sheets export is not set up.'));
    render(<ExportControls reportTitle="Member Roster" source={SOURCE} />);

    await user.click(await screen.findByRole('button', { name: 'Google Sheets' }));

    expect(mockToastError).toHaveBeenCalledWith('Google Sheets export is not set up.');
    expect(screen.queryByRole('link')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Google Sheets' })).toBeEnabled();
  });

  it('drops the link when a different report is shown', async () => {
    const user = userEvent.setup();
    const { rerender } = render(<ExportControls reportTitle="Event Attendance" source={SOURCE} />);
    await user.click(await screen.findByRole('button', { name: 'Google Sheets' }));
    expect(await screen.findByRole('link', { name: /Open the sheet/ })).toBeInTheDocument();

    rerender(<ExportControls reportTitle="Member Roster" source={{ report_type: 'member_roster' }} />);

    expect(screen.queryByRole('link')).not.toBeInTheDocument();
  });
});
