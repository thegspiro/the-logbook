import React, { useState, useRef } from 'react';
import { useNavigate } from 'react-router';
import { Upload, Download, FileText, CheckCircle, ArrowRight, AlertTriangle } from 'lucide-react';
import toast from 'react-hot-toast';
import { inventoryService } from '../services/api';
import type { InventoryImportResult } from '../services/api';
import { countOf } from '../utils/countOf';
import { formatNumber } from '../utils/dateFormatting';
import { getErrorMessage } from '@/utils/errorHandling';
import { parseCsvRecords, csvValue } from '@/utils/csv';
import { OperationsPageHeader } from '@/components/operations/OperationsPageHeader';

interface PreviewRow {
  name: string;
  category: string;
  itemType: string;
  serialNumber: string;
  status: string;
  condition: string;
  quantity: string;
  trackingType: string;
}

/**
 * Whether a dry-run response carries the report the preview renders. Anything
 * else (a proxy's error page, an empty body) is a check that did not run, not a
 * report to read fields from: rendering one took the whole preview down.
 */
function isImportReport(value: unknown): value is InventoryImportResult {
  if (typeof value !== 'object' || value === null) return false;
  const report = value as Partial<InventoryImportResult>;
  return (
    typeof report.imported === 'number' &&
    typeof report.failed === 'number' &&
    typeof report.total_rows === 'number' &&
    Array.isArray(report.errors) &&
    Array.isArray(report.warnings)
  );
}

const ImportInventory: React.FC = () => {
  const navigate = useNavigate();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [importing, setImporting] = useState(false);
  const [validating, setValidating] = useState(false);
  const [previewData, setPreviewData] = useState<PreviewRow[]>([]);
  const [totalRows, setTotalRows] = useState(0);
  const [importResult, setImportResult] = useState<InventoryImportResult | null>(null);
  // The server's dry run of the chosen file: the rows the import would refuse,
  // shown under the preview before Import rather than after it (W43-5).
  const [rowCheck, setRowCheck] = useState<InventoryImportResult | null>(null);
  const [rowCheckState, setRowCheckState] = useState<'idle' | 'checking' | 'done' | 'failed'>('idle');
  // A slow check for a file the officer has since replaced must not land on
  // the new file's preview.
  const checkedFile = useRef<File | null>(null);

  const clearFile = () => {
    setFile(null);
    setPreviewData([]);
    setTotalRows(0);
    setImportResult(null);
    setRowCheck(null);
    setRowCheckState('idle');
    checkedFile.current = null;
    // A file input fires no change event for the file it already holds, so
    // left holding the removed sheet, choosing that sheet again did nothing.
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  const handleFileSelect = (event: React.ChangeEvent<HTMLInputElement>) => {
    const selectedFile = event.target.files?.[0];
    if (!selectedFile) return;

    if (!selectedFile.name.toLowerCase().endsWith('.csv')) {
      toast.error('Choose a .csv file');
      return;
    }

    setFile(selectedFile);
    setPreviewData([]);
    setImportResult(null);
    setRowCheck(null);
    setRowCheckState('idle');
    void validateFile(selectedFile);
  };

  const checkRows = async (csvFile: File) => {
    checkedFile.current = csvFile;
    setRowCheckState('checking');
    try {
      const result: unknown = await inventoryService.importItemsCsv(csvFile, { dryRun: true });
      if (checkedFile.current !== csvFile) return;
      if (!isImportReport(result)) {
        setRowCheckState('failed');
        return;
      }
      setRowCheck(result);
      setRowCheckState('done');
    } catch {
      if (checkedFile.current !== csvFile) return;
      setRowCheckState('failed');
    }
  };

  const validateFile = async (csvFile: File) => {
    setValidating(true);
    try {
      const text = await csvFile.text();
      // The backend parses this file properly on import; this preview used to
      // split on bare commas, so an item named "Gauze Pads, 4x4" previewed as
      // "Gauze Pads" with every later column shifted — the preview disagreed
      // with what the import would actually do, which is worse than no preview.
      const { headers, rows } = parseCsvRecords(text);

      if (headers.length === 0) {
        toast.error('The file is empty or has no header row.');
        setValidating(false);
        return;
      }

      if (!headers.includes('name')) {
        toast.error('The file has no "Name" column. Download the template to see the expected columns.');
        setValidating(false);
        return;
      }

      if (rows.length === 0) {
        toast.error('The file has a header row but no items.');
        setValidating(false);
        return;
      }

      const preview: PreviewRow[] = rows.slice(0, 5).map((record) => ({
        name: csvValue(record, 'name'),
        category: csvValue(record, 'category', 'category name'),
        itemType: csvValue(record, 'item type', 'type'),
        serialNumber: csvValue(record, 'serial number'),
        status: csvValue(record, 'status'),
        condition: csvValue(record, 'condition'),
        quantity: csvValue(record, 'quantity'),
        trackingType: csvValue(record, 'tracking type'),
      }));

      const dataRowCount = rows.length;
      setTotalRows(dataRowCount);
      setPreviewData(preview);
      toast.success(`Found ${dataRowCount} item${dataRowCount === 1 ? '' : 's'} in the file`);
      void checkRows(csvFile);
    } catch {
      toast.error('Could not read the CSV file. Check that it matches the template.');
    }
    setValidating(false);
  };

  const handleImport = async () => {
    if (!file) return;

    setImporting(true);
    try {
      const result = await inventoryService.importItemsCsv(file);
      setImportResult(result);

      if (result.imported > 0) {
        toast.success(`Imported ${result.imported} item${result.imported === 1 ? '' : 's'}`);
      }
      if (result.failed > 0) {
        toast.error(
          `${result.failed} item${result.failed === 1 ? '' : 's'} failed to import. Check the details below.`
        );
      }
    } catch (err: unknown) {
      toast.error(getErrorMessage(err, 'Failed to import inventory items'));
    }
    setImporting(false);
  };

  const handleDownloadTemplate = async () => {
    try {
      const blob = await inventoryService.downloadImportTemplate();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'inventory_import_template.csv';
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      toast.success('Template downloaded');
    } catch {
      toast.error('Failed to download template');
    }
  };

  // Once the dry run has answered, the button promises what the import will do;
  // until then (or if the check failed) the file's own row count is all there is.
  const importCount = rowCheckState === 'done' && rowCheck ? rowCheck.imported : totalRows;

  return (
    <div className="min-h-screen">
      <div data-page-main className="mx-auto max-w-7xl px-4 py-6 sm:px-6 sm:py-8">
        <OperationsPageHeader
          adminHeader
          underHub="/inventory/admin"
          icon={Upload}
          title="Import Inventory from CSV"
          breadcrumbLabel="Import"
          subtitle="Add many items at once from a spreadsheet"
        />

        {/* Instructions */}
        <div className="mb-8 rounded-lg border border-blue-500/50 bg-blue-500/10 p-6">
          <h2 className="text-theme-text-primary mb-3 flex items-center space-x-2 font-bold">
            <FileText className="h-5 w-5 text-blue-700 dark:text-blue-400" />
            <span>How to Import Inventory</span>
          </h2>
          <ol className="text-theme-text-secondary ml-6 list-decimal space-y-2 text-sm">
            <li>Download the CSV template below</li>
            <li>
              Fill in your inventory items (only <strong>Name</strong> is required)
            </li>
            <li>Categories are matched by name &mdash; create them first if needed</li>
            <li>Leave out barcodes — each item gets one automatically</li>
            <li>Upload the completed CSV and review the preview</li>
          </ol>

          <div className="mt-4 border-t border-blue-500/30 pt-4">
            <button
              onClick={() => {
                void handleDownloadTemplate();
              }}
              className="touch:min-h-11 flex items-center space-x-2 rounded-lg bg-red-800 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-red-900"
            >
              <Download className="h-4 w-4" />
              <span>Download CSV Template</span>
            </button>
          </div>
        </div>

        {/* File Upload */}
        {!importResult && (
          <div className="card mb-8 p-8">
            <h2 className="text-theme-text-primary mb-4 font-bold">Step 1: Upload CSV File</h2>

            {/* sr-only rather than hidden: display:none took the only file
                control out of the tab order, so the import could not be
                started without a mouse. It precedes the zone so the zone can
                show its focus as a peer. */}
            <input
              ref={fileInputRef}
              type="file"
              accept=".csv"
              data-testid="csv-file-input"
              onChange={handleFileSelect}
              aria-label="Choose a CSV file"
              className="peer sr-only"
            />
            <div
              onClick={() => fileInputRef.current?.click()}
              className="border-theme-input-border peer-focus-visible:ring-theme-focus-ring cursor-pointer rounded-lg border-2 border-dashed p-12 text-center transition-colors peer-focus-visible:ring-2 hover:border-blue-500"
            >
              <Upload className="text-theme-text-muted mx-auto mb-4 h-16 w-16" />
              {file ? (
                <>
                  <p className="text-theme-text-primary mb-1 font-medium break-all">{file.name}</p>
                  <p className="text-theme-text-muted text-sm">{(file.size / 1024).toFixed(2)} KB</p>
                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      clearFile();
                    }}
                    className="mt-3 text-sm text-red-700 hover:text-red-700 dark:text-red-400 dark:hover:text-red-300"
                  >
                    Remove file
                  </button>
                </>
              ) : (
                <>
                  <p className="text-theme-text-primary mb-1 font-medium">Choose a CSV file</p>
                  <p className="text-theme-text-muted text-sm">Only .csv files are accepted</p>
                </>
              )}
            </div>

            {validating && (
              <div className="mt-4 flex items-center justify-center space-x-2 text-blue-700 dark:text-blue-400">
                <div className="h-5 w-5 animate-spin rounded-full border-b-2 border-blue-400"></div>
                <span>Validating file...</span>
              </div>
            )}
          </div>
        )}

        {/* Preview */}
        {previewData.length > 0 && !importResult && (
          <div className="card mb-8 p-8">
            <h2 className="text-theme-text-primary mb-4 font-bold">Step 2: Preview Data</h2>
            <p className="text-theme-text-secondary mb-4 text-sm">
              Showing first {previewData.length} of {totalRows} item{totalRows === 1 ? '' : 's'} from the file
            </p>

            <div className="rwd-table-container overflow-x-auto">
              <table className="rwd-table rwd-table-wide w-full text-sm">
                <thead className="bg-theme-input-bg border-theme-surface-border border-b">
                  <tr>
                    <th scope="col" className="text-theme-text-secondary px-4 py-2 text-left">
                      Name
                    </th>
                    <th scope="col" className="text-theme-text-secondary px-4 py-2 text-left">
                      Category
                    </th>
                    <th scope="col" className="text-theme-text-secondary px-4 py-2 text-left">
                      Type
                    </th>
                    <th scope="col" className="text-theme-text-secondary px-4 py-2 text-left">
                      Serial #
                    </th>
                    <th scope="col" className="text-theme-text-secondary px-4 py-2 text-left">
                      Status
                    </th>
                    <th scope="col" className="text-theme-text-secondary px-4 py-2 text-left">
                      Condition
                    </th>
                    <th scope="col" className="text-theme-text-secondary px-4 py-2 text-left">
                      Qty
                    </th>
                    <th scope="col" className="text-theme-text-secondary px-4 py-2 text-left">
                      Tracking
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-theme-surface-border divide-y">
                  {previewData.map((row, index) => (
                    <tr key={index} className="hover:bg-theme-surface-secondary">
                      <td data-label="Name" className="rwd-table-lead text-theme-text-primary px-4 py-2 font-medium">
                        {row.name}
                      </td>
                      <td data-label="Category" className="text-theme-text-secondary px-4 py-2">
                        {row.category || '—'}
                      </td>
                      <td data-label="Type" className="text-theme-text-secondary px-4 py-2">
                        {row.itemType || '—'}
                      </td>
                      <td data-label="Serial #" className="text-theme-text-secondary px-4 py-2 font-mono break-all">
                        {row.serialNumber || '—'}
                      </td>
                      <td data-label="Status" className="text-theme-text-secondary px-4 py-2">
                        {row.status || 'available'}
                      </td>
                      <td data-label="Condition" className="text-theme-text-secondary px-4 py-2">
                        {row.condition || 'good'}
                      </td>
                      <td data-label="Qty" className="text-theme-text-secondary px-4 py-2">
                        {row.quantity || '1'}
                      </td>
                      <td data-label="Tracking" className="text-theme-text-secondary px-4 py-2">
                        {row.trackingType || 'individual'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="mt-6" role="status" aria-live="polite">
              {rowCheckState === 'checking' && (
                <p className="text-theme-text-secondary text-sm">
                  Checking every row against the department&apos;s records…
                </p>
              )}
              {rowCheckState === 'failed' && (
                <p className="text-theme-text-secondary text-sm">
                  The rows could not be checked before import. Any that are refused will be listed after you import.
                </p>
              )}
              {rowCheckState === 'done' && rowCheck && (
                <div className="space-y-3">
                  <p className="text-theme-text-primary text-sm font-medium">
                    {rowCheck.failed === 0
                      ? `All ${countOf(rowCheck.total_rows, 'row')} passed the checks.`
                      : `${formatNumber(rowCheck.imported)} of ${countOf(rowCheck.total_rows, 'row')} will import. ${formatNumber(rowCheck.failed)} will be skipped:`}
                  </p>
                  {rowCheck.errors.length > 0 && (
                    <div className="rounded-lg border border-red-500/30 bg-red-500/10 p-4">
                      <h3 className="mb-2 font-bold text-red-700 dark:text-red-300">Rows that will be skipped</h3>
                      <div className="space-y-1 text-sm">
                        {rowCheck.errors.map((error, index) => (
                          <p key={index} className="text-red-700 dark:text-red-200">
                            Row {error.row}: {error.error}
                          </p>
                        ))}
                      </div>
                    </div>
                  )}
                  {rowCheck.warnings.length > 0 && (
                    <div className="rounded-lg border border-yellow-500/30 bg-yellow-500/10 p-4">
                      <h3 className="mb-2 flex items-center gap-2 font-bold text-yellow-700 dark:text-yellow-300">
                        <AlertTriangle className="h-4 w-4" />
                        Will import, with a warning
                      </h3>
                      <div className="space-y-1 text-sm">
                        {rowCheck.warnings.map((warning, index) => (
                          <p key={index} className="text-yellow-700 dark:text-yellow-200">
                            {warning}
                          </p>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>

            <div className="mt-6 flex items-center justify-end">
              <button
                onClick={() => {
                  void handleImport();
                }}
                disabled={importing || importCount === 0}
                className="flex items-center space-x-2 rounded-lg bg-gradient-to-r from-green-700 to-emerald-700 px-6 py-3 text-white shadow-lg transition-all hover:from-green-800 hover:to-emerald-800 hover:shadow-xl disabled:cursor-not-allowed disabled:opacity-50"
              >
                {importing ? (
                  <>
                    <div className="h-5 w-5 animate-spin rounded-full border-b-2 border-white"></div>
                    <span>Importing...</span>
                  </>
                ) : (
                  <>
                    <CheckCircle className="h-5 w-5" />
                    <span>
                      Import {importCount} Item{importCount === 1 ? '' : 's'}
                    </span>
                  </>
                )}
              </button>
            </div>
          </div>
        )}

        {/* Import Results */}
        {importResult && (
          <div className="card p-8">
            <div className="mb-6 text-center">
              {importResult.imported > 0 ? (
                <CheckCircle className="mx-auto mb-4 h-16 w-16 text-green-700 dark:text-green-400" />
              ) : (
                <AlertTriangle className="mx-auto mb-4 h-16 w-16 text-red-700 dark:text-red-400" />
              )}
              <h2 className="text-theme-text-primary mb-2 text-2xl font-bold">
                {importResult.imported > 0 ? 'Import Complete' : 'Nothing Was Imported'}
              </h2>
              <p className="text-theme-text-secondary">
                Processed {importResult.total_rows} row{importResult.total_rows === 1 ? '' : 's'} from the CSV file
              </p>
            </div>

            <div className="mb-6 grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div className="rounded-lg border border-green-500/30 bg-green-500/10 p-4 text-center">
                <p className="text-2xl font-bold text-green-700 dark:text-green-400">{importResult.imported}</p>
                <p className="text-sm text-green-700 dark:text-green-300">Imported</p>
              </div>
              <div className="rounded-lg border border-red-500/30 bg-red-500/10 p-4 text-center">
                <p className="text-2xl font-bold text-red-700 dark:text-red-400">{importResult.failed}</p>
                <p className="text-sm text-red-700 dark:text-red-300">Failed</p>
              </div>
            </div>

            {importResult.warnings.length > 0 && (
              <div className="mb-4 rounded-lg border border-yellow-500/30 bg-yellow-500/10 p-4">
                <h3 className="mb-2 flex items-center gap-2 font-bold text-yellow-700 dark:text-yellow-300">
                  <AlertTriangle className="h-4 w-4" />
                  Warnings:
                </h3>
                <div className="space-y-1 text-sm">
                  {importResult.warnings.map((warning, index) => (
                    <p key={index} className="text-yellow-700 dark:text-yellow-200">
                      {warning}
                    </p>
                  ))}
                </div>
              </div>
            )}

            {importResult.errors.length > 0 && (
              <div className="mb-6 rounded-lg border border-red-500/30 bg-red-500/10 p-4">
                <h3 className="mb-2 font-bold text-red-700 dark:text-red-300">Errors:</h3>
                <div className="space-y-1 text-sm">
                  {importResult.errors.map((error, index) => (
                    <p key={index} className="text-red-700 dark:text-red-200">
                      Row {error.row}: {error.error}
                    </p>
                  ))}
                </div>
              </div>
            )}

            <div className="flex flex-wrap items-center justify-center gap-3">
              <button
                onClick={clearFile}
                className="border-theme-input-border text-theme-text-secondary hover:text-theme-text-primary flex items-center space-x-2 rounded-lg border px-6 py-3 transition-colors"
              >
                <Upload className="h-4 w-4" />
                <span>Import More</span>
              </button>
              <button
                onClick={() => void navigate('/inventory')}
                className="flex items-center space-x-2 rounded-lg bg-red-800 px-6 py-3 text-white transition-colors hover:bg-red-900"
              >
                <span>View Inventory</span>
                <ArrowRight className="h-4 w-4" />
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};

export default ImportInventory;
