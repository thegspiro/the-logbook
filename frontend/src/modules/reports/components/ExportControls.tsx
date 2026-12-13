/**
 * ExportControls Component
 *
 * CSV, Excel and PDF downloads of the report on screen. All three are built
 * and audited on the server, which re-runs the report rather than printing
 * rows the page holds: the PDF gets the department's letterhead, page numbers,
 * a header row on every page and the department's time zone, the Excel
 * workbook typed number and date cells that open in Excel or Google Sheets,
 * and every download is recorded, which a browser print could do none of.
 *
 * "Google Sheets" appears only when the department's Google Workspace
 * integration names a reports folder: the server writes the same workbook
 * into that Shared Drive as a Google Sheet and hands back its link.
 */

import React, { useEffect, useState } from 'react';
import { Download, ExternalLink, FileSpreadsheet, FileText, Loader2, Sheet } from 'lucide-react';
import toast from 'react-hot-toast';

import { SignatureLinesOption } from '@/components/SignatureLinesOption';
import { saveFile } from '@/utils/fileDownload';
import { getErrorMessage } from '@/utils/errorHandling';
import { reportsApiService } from '../services/api';
import { ReportExportFormat, type ReportExportSource } from '../types';

interface ExportControlsProps {
  reportTitle: string;
  /** What produced the report on screen; null when nothing can be re-run. */
  source: ReportExportSource | null;
  /** True when the report has nothing to export. */
  disabled?: boolean;
}

// Only a Google Sheets address is ever rendered as a link, whatever the
// response says.
const GOOGLE_SHEETS_URL = /^https:\/\/docs\.google\.com\/spreadsheets\/d\/[A-Za-z0-9_-]+\/edit$/;

/** The busy marker for the Google Sheets button, beside the download formats. */
const GOOGLE_SHEETS = 'google_sheets';
type BusyAction = ReportExportFormat | typeof GOOGLE_SHEETS;

const BUTTON_CLASS =
  'bg-theme-surface text-theme-text-secondary hover:bg-theme-surface-hover focus:ring-theme-focus-ring touch:min-h-11 inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm font-medium transition-colors focus:ring-2 focus:outline-hidden disabled:cursor-not-allowed disabled:opacity-50';

export const ExportControls: React.FC<ExportControlsProps> = ({ reportTitle, source, disabled = false }) => {
  const [busy, setBusy] = useState<BusyAction | null>(null);
  const [signatureLines, setSignatureLines] = useState(false);
  const [sheetsAvailable, setSheetsAvailable] = useState(false);
  const [sheetUrl, setSheetUrl] = useState<string | null>(null);

  useEffect(() => {
    let current = true;
    reportsApiService
      .getGoogleSheetsExportStatus()
      .then((available) => {
        if (current) setSheetsAvailable(available);
      })
      // Not offering the button is the right answer when the question fails.
      .catch(() => undefined);
    return () => {
      current = false;
    };
  }, []);

  // A link to the last report's sheet must not sit beside a different report.
  useEffect(() => {
    setSheetUrl(null);
  }, [source]);

  const download = async (format: ReportExportFormat) => {
    if (!source) return;
    setBusy(format);
    try {
      const fallbackName = `${reportTitle.replace(/\s+/g, '_').toLowerCase()}.${format}`;
      const request =
        format === ReportExportFormat.PDF && signatureLines ? { ...source, signature_lines: true } : source;
      saveFile(await reportsApiService.exportReport(request, format, fallbackName));
    } catch (err: unknown) {
      toast.error(getErrorMessage(err, 'Could not download the report'));
    } finally {
      setBusy(null);
    }
  };

  const sendToGoogleSheets = async () => {
    if (!source) return;
    setBusy(GOOGLE_SHEETS);
    setSheetUrl(null);
    try {
      const created = await reportsApiService.exportToGoogleSheets(source);
      if (GOOGLE_SHEETS_URL.test(created.url)) setSheetUrl(created.url);
      toast.success("Report saved to the department's Google Drive");
    } catch (err: unknown) {
      toast.error(getErrorMessage(err, 'Could not send the report to Google Sheets'));
    } finally {
      setBusy(null);
    }
  };

  const unavailable = disabled || source === null || busy !== null;

  return (
    <div className="flex flex-wrap items-center gap-2">
      <SignatureLinesOption checked={signatureLines} onChange={setSignatureLines} disabled={unavailable} />
      <button
        type="button"
        disabled={unavailable}
        aria-busy={busy === ReportExportFormat.CSV}
        onClick={() => void download(ReportExportFormat.CSV)}
        className={BUTTON_CLASS}
      >
        {busy === ReportExportFormat.CSV ? (
          <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
        ) : (
          <Download className="h-3.5 w-3.5" aria-hidden="true" />
        )}
        CSV
      </button>
      <button
        type="button"
        disabled={unavailable}
        aria-busy={busy === ReportExportFormat.XLSX}
        onClick={() => void download(ReportExportFormat.XLSX)}
        className={BUTTON_CLASS}
      >
        {busy === ReportExportFormat.XLSX ? (
          <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
        ) : (
          <FileSpreadsheet className="h-3.5 w-3.5" aria-hidden="true" />
        )}
        Excel
      </button>
      <button
        type="button"
        disabled={unavailable}
        aria-busy={busy === ReportExportFormat.PDF}
        onClick={() => void download(ReportExportFormat.PDF)}
        className={BUTTON_CLASS}
      >
        {busy === ReportExportFormat.PDF ? (
          <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
        ) : (
          <FileText className="h-3.5 w-3.5" aria-hidden="true" />
        )}
        PDF
      </button>
      {sheetsAvailable && (
        <button
          type="button"
          disabled={unavailable}
          aria-busy={busy === GOOGLE_SHEETS}
          onClick={() => void sendToGoogleSheets()}
          className={BUTTON_CLASS}
        >
          {busy === GOOGLE_SHEETS ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
          ) : (
            <Sheet className="h-3.5 w-3.5" aria-hidden="true" />
          )}
          Google Sheets
        </button>
      )}
      {sheetUrl && (
        <a
          href={sheetUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="text-theme-text-primary touch:min-h-11 inline-flex items-center gap-1 text-sm font-medium underline"
        >
          Open the sheet
          <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
          <span className="sr-only">(opens in a new tab)</span>
        </a>
      )}
    </div>
  );
};
