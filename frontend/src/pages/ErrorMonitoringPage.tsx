import React, { useState, useEffect, useCallback, useRef } from 'react';
import { Link } from 'react-router';
import { Collapsible } from '../components/ux';
import { AdminPageHeader } from '../components/admin/AdminPageHeader';
import { errorLogsService, type ErrorCodeEntry } from '../services/api';
import { errorTracker, type ErrorLog } from '../services/errorTracking';
import { useAuthStore } from '../stores/authStore';
import { useTimezone } from '../hooks/useTimezone';
import { formatDateTime, formatNumber, formatTime, getTodayLocalDate } from '../utils/dateFormatting';
import { contextText, errorAction, errorPage } from '../utils/errorContext';
import toast from 'react-hot-toast';

import { useConfirm } from '../contexts/ConfirmContext';
import { StatGrid } from '@/components/ux/StatGrid';
/**
 * Where the error was raised. Rows written before the `source` context key
 * existed carry neither marker, so they fall back to "Client".
 */
function sourceLabel(error: ErrorLog): string {
  // A scheduled task's failure has no request and no member behind it; it is
  // written by persist_task_error_log on the server's own schedule.
  if (error.context.source === 'scheduled_task') return 'Scheduled task';
  if (error.context.source === 'backend' || error.errorType?.startsWith('BACKEND_')) {
    return 'Server';
  }
  return 'Client';
}

/**
 * Who the failure happened to. The backend resolves the stored id to a name;
 * an unresolved one means the account is gone, which is worth saying rather
 * than leaving the reader to wonder why there is no name. The id itself stays
 * on the row in full — truncated, it cannot be searched for or matched against
 * a support ticket.
 */
function affectedUserLabel(error: ErrorLog): string {
  if (!error.userName) return 'Account not found';
  return error.userUsername ? `${error.userName} (${error.userUsername})` : error.userName;
}

function statusLabel(context: Record<string, unknown>): string | null {
  const status = context.status;
  return typeof status === 'number' || typeof status === 'string' ? String(status) : null;
}

function sourceLocation(context: Record<string, unknown>): string | null {
  const filename = contextText(context, 'filename');
  if (!filename) return null;
  const line = typeof context.line === 'number' ? context.line : null;
  const column = typeof context.column === 'number' ? context.column : null;
  return `${filename}${line !== null ? `:${line}` : ''}${column !== null ? `:${column}` : ''}`;
}

/**
 * Error Monitoring Dashboard
 *
 * Displays all tracked errors with filtering, statistics, and export capabilities.
 * Useful for administrators to identify and troubleshoot issues.
 * Data is fetched from the backend API.
 */
const ErrorMonitoringPage: React.FC = () => {
  const { confirm } = useConfirm();
  const tz = useTimezone();
  const { checkPermission } = useAuthStore();
  const canClearErrors = checkPermission('audit.manage');
  // The export endpoint requires audit.export; offered without it, the button
  // only ever answered "Could not export errors".
  const canExportErrors = checkPermission('audit.export');
  const [errors, setErrors] = useState<ErrorLog[]>([]);
  const [filter, setFilter] = useState<string>('all');
  const [stats, setStats] = useState<{
    total: number;
    byType: Record<string, number>;
    recentErrors: ErrorLog[];
  } | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [errorCodes, setErrorCodes] = useState<ErrorCodeEntry[]>([]);
  const [codeSearch, setCodeSearch] = useState('');
  const [expandedErrors, setExpandedErrors] = useState<Set<string>>(new Set());

  const toggleDetails = (id: string) => {
    setExpandedErrors((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  // Numbers each load; only the latest may write. The 10-second refresh and a
  // filter change can overlap, and a slower earlier answer would otherwise put
  // every type's errors back under the type just chosen.
  const loadRequest = useRef(0);

  const loadErrors = useCallback(async () => {
    const request = ++loadRequest.current;
    try {
      const [errorList, errorStats] = await Promise.all([
        errorTracker.getErrors(filter !== 'all' ? { error_type: filter } : undefined),
        errorTracker.getErrorStats(),
      ]);
      if (request !== loadRequest.current) return;
      setErrors(errorList);
      setStats(errorStats);
      setLoadError(null);
    } catch {
      if (request !== loadRequest.current) return;
      setLoadError('Could not load error data.');
    }
    setLoading(false);
  }, [filter]);

  useEffect(() => {
    void loadErrors();
    const interval = setInterval(() => {
      if (!document.hidden) void loadErrors();
    }, 10000);
    return () => clearInterval(interval);
  }, [loadErrors]);

  useEffect(() => {
    // Static reference data — fetched once; the section simply doesn't render
    // if it can't be loaded.
    errorLogsService.getErrorCodes().then(setErrorCodes, () => setErrorCodes([]));
  }, []);

  const exportErrors = async () => {
    try {
      const dataStr = await errorTracker.exportErrors();
      const dataBlob = new Blob([dataStr], { type: 'application/json' });
      const url = URL.createObjectURL(dataBlob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `error-log-${getTodayLocalDate(tz)}.json`;
      link.click();
      URL.revokeObjectURL(url);
    } catch {
      toast.error('Could not export errors');
    }
  };

  const clearAllErrors = async () => {
    if (
      await confirm({
        title: 'Clear all errors?',
        message: 'Every recorded error is discarded, along with the history behind these statistics.',
        confirmLabel: 'Clear all',
        cancelLabel: 'Keep them',
      })
    ) {
      try {
        await errorTracker.clearErrors();
        setErrors([]);
        setStats(null);
      } catch {
        toast.error('Could not clear errors');
      }
    }
  };

  // The list is the newest 100 rows (errorTracker.getErrors);
  // the count it is measured against is the selected type's, or the overall
  // total, from the stats read with it.
  const matchingTotal = stats ? (filter === 'all' ? stats.total : (stats.byType[filter] ?? 0)) : 0;
  const listCapped = errors.length > 0 && matchingTotal > errors.length;

  if (loading) {
    return (
      <div className="mx-auto max-w-7xl p-6">
        <div className="text-theme-text-secondary">Loading error data...</div>
      </div>
    );
  }

  if (loadError) {
    return (
      <div role="alert" className="mx-auto max-w-7xl p-6 text-center">
        <p className="mb-4 text-red-700 dark:text-red-400">{loadError}</p>
        <button type="button" className="btn-primary" onClick={() => void loadErrors()}>
          Retry
        </button>
      </div>
    );
  }

  return (
    <div className="mx-auto min-h-screen max-w-7xl p-6">
      <AdminPageHeader
        title="Error Monitor"
        description="Errors members have run into, and how to resolve them"
        className="mb-6"
      />

      {/* Statistics Cards */}
      {stats && (
        <StatGrid columns={4} gap={4} className="mb-6">
          <div className="bg-theme-surface rounded-lg p-6 shadow-md backdrop-blur-xs">
            <div className="text-theme-text-muted mb-1 text-sm font-medium">Total Errors</div>
            <div className="text-theme-text-primary text-3xl font-bold">{stats.total}</div>
          </div>

          {Object.entries(stats.byType)
            .sort(([, a], [, b]) => b - a)
            .slice(0, 3)
            .map(([type, count]) => (
              <div key={type} className="bg-theme-surface rounded-lg p-6 shadow-md backdrop-blur-xs">
                <div className="text-theme-text-muted mb-1 truncate text-sm font-medium">{type}</div>
                <div className="text-3xl font-bold text-red-600">{count}</div>
              </div>
            ))}
        </StatGrid>
      )}

      {/* Actions Bar */}
      <div className="bg-theme-surface mb-6 flex flex-wrap items-center justify-between gap-4 rounded-lg p-4 shadow-md backdrop-blur-xs">
        <div className="flex items-center gap-2">
          <label htmlFor="error-type-filter" className="text-theme-text-secondary text-sm font-medium">
            Filter:
          </label>
          <select
            id="error-type-filter"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            className="form-input"
          >
            <option value="all">All Errors</option>
            {stats &&
              Object.keys(stats.byType).map((type) => (
                <option key={type} value={type}>
                  {type} ({stats.byType[type]})
                </option>
              ))}
          </select>
        </div>

        <div className="flex gap-2">
          {canExportErrors && (
            <button
              onClick={() => {
                void exportErrors();
              }}
              className="btn-secondary text-sm font-medium text-blue-900 dark:text-blue-300"
            >
              Export Errors
            </button>
          )}
          {canClearErrors && (
            <button
              onClick={() => {
                void clearAllErrors();
              }}
              className="btn-secondary text-sm font-medium text-red-700 dark:text-red-400"
            >
              Clear All
            </button>
          )}
        </div>
      </div>

      {/* Error List */}
      <div className="bg-theme-surface overflow-hidden rounded-lg shadow-md backdrop-blur-xs">
        {errors.length === 0 ? (
          <div className="text-theme-text-muted p-8 text-center">
            <svg
              className="text-theme-text-muted mx-auto mb-4 h-12 w-12"
              fill="none"
              stroke="currentColor"
              viewBox="0 0 24 24"
            >
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeWidth={2}
                d="M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z"
              />
            </svg>
            <p className="text-lg font-medium">No errors found</p>
            <p className="mt-1 text-sm">
              {filter === 'all' ? 'No errors have been recorded.' : `No errors of type "${filter}"`}
            </p>
          </div>
        ) : (
          <div className="rwd-table-container overflow-x-auto">
            {listCapped && (
              <p className="border-theme-surface-border text-theme-text-secondary border-b px-6 py-3 text-sm">
                Showing the newest {formatNumber(errors.length)} of {formatNumber(matchingTotal)} errors.
              </p>
            )}
            <table className="rwd-table rwd-table-2xwide divide-theme-surface-border min-w-full divide-y">
              <thead className="bg-theme-surface-secondary">
                <tr>
                  <th
                    scope="col"
                    className="text-theme-text-muted px-6 py-3 text-left text-xs font-medium tracking-wider uppercase"
                  >
                    Timestamp
                  </th>
                  <th
                    scope="col"
                    className="text-theme-text-muted px-6 py-3 text-left text-xs font-medium tracking-wider uppercase"
                  >
                    Error Type
                  </th>
                  <th
                    scope="col"
                    className="text-theme-text-muted px-6 py-3 text-left text-xs font-medium tracking-wider uppercase"
                  >
                    Source
                  </th>
                  <th
                    scope="col"
                    className="text-theme-text-muted px-6 py-3 text-left text-xs font-medium tracking-wider uppercase"
                  >
                    Message
                  </th>
                  <th
                    scope="col"
                    className="text-theme-text-muted px-6 py-3 text-left text-xs font-medium tracking-wider uppercase"
                  >
                    Page &amp; Action
                  </th>
                  <th
                    scope="col"
                    className="text-theme-text-muted px-6 py-3 text-left text-xs font-medium tracking-wider uppercase"
                  >
                    Error ID
                  </th>
                  <th scope="col" className="px-6 py-3">
                    <span className="sr-only">Details</span>
                  </th>
                </tr>
              </thead>
              <tbody className="divide-theme-surface-border divide-y">
                {errors.map((error) => (
                  <React.Fragment key={error.id}>
                    <tr className="hover:bg-theme-surface-hover">
                      <td data-label="Timestamp" className="text-theme-text-primary px-6 py-4 text-sm">
                        {formatDateTime(error.timestamp, tz)}
                      </td>
                      <td data-label="Error Type" className="px-6 py-4">
                        <div className="min-w-0">
                          <span
                            className={`inline-flex rounded-full px-2 py-1 text-xs leading-5 font-semibold ${
                              error.errorType?.startsWith('BACKEND_')
                                ? 'bg-orange-100 text-orange-800 dark:bg-orange-500/20 dark:text-orange-400'
                                : 'bg-red-100 text-red-900 dark:bg-red-500/20 dark:text-red-300'
                            }`}
                          >
                            {error.errorType}
                          </span>
                          {/* A collapsed burst reports once with a count. Without
                          showing it, "one error" and "one error that happened
                          400 times in a minute" look identical. */}
                          {typeof error.context.occurrences === 'number' && error.context.occurrences > 1 && (
                            <span className="text-theme-text-muted ml-2 text-xs font-semibold">
                              ×{error.context.occurrences}
                            </span>
                          )}
                        </div>
                      </td>
                      <td data-label="Source" className="text-theme-text-secondary px-6 py-4 text-xs whitespace-nowrap">
                        {sourceLabel(error)}
                      </td>
                      <td data-label="Message" className="text-theme-text-secondary px-6 py-4 text-sm">
                        {/* The cap sits on a block, not the cell: a table cell's
                          max-width is not reliably honoured, and an uncapped
                          message set the table's width. One wrapper also keeps the
                          two lines stacked when the row reflows into a card. The
                          titles keep the full text, and the detail row repeats the
                          technical message. The block is a one-column grid because
                          a truncated line still reports its whole length as its
                          min-content width, which held a phone card 320px wide;
                          a minmax(0, 1fr) track lets it shrink and still truncate.
                          Page & Action below relies on the same. */}
                        <div className="grid max-w-xs min-w-0 grid-cols-1">
                          <div className="truncate" title={error.userMessage}>
                            {error.userMessage}
                          </div>
                          {/* The technical message is what an administrator
                            actually needs to act on; the user message above is
                            what the member was shown. */}
                          {error.errorMessage && error.errorMessage !== error.userMessage && (
                            <div
                              className="text-theme-text-muted mt-1 truncate font-mono text-xs"
                              title={error.errorMessage}
                            >
                              {error.errorMessage}
                            </div>
                          )}
                        </div>
                      </td>
                      <td data-label="Page & Action" className="text-theme-text-secondary px-6 py-4 text-sm">
                        <div className="grid max-w-xs grid-cols-1">
                          <div className="truncate text-xs" title={errorPage(error.context)}>
                            <span className="text-theme-text-muted font-medium">Page:</span>{' '}
                            <span className="font-mono">{errorPage(error.context)}</span>
                          </div>
                          <div className="mt-1 truncate text-xs" title={errorAction(error.context)}>
                            <span className="text-theme-text-muted font-medium">Action:</span>{' '}
                            {errorAction(error.context)}
                          </div>
                        </div>
                      </td>
                      <td
                        data-label="Error ID"
                        className="text-theme-text-muted px-6 py-4 font-mono text-xs whitespace-nowrap"
                      >
                        {error.id?.split('-')[0]}
                      </td>
                      <td data-label="Details" className="px-6 py-4 text-right whitespace-nowrap">
                        <button
                          type="button"
                          className="touch:min-h-11 text-sm font-medium text-blue-900 hover:underline dark:text-blue-300"
                          // Every row's button read "View details" alone (W75).
                          aria-label={`${expandedErrors.has(error.id) ? 'Hide' : 'View'} details of ${error.errorType ?? 'error'} ${error.id?.split('-')[0] ?? ''}`.trim()}
                          aria-expanded={expandedErrors.has(error.id)}
                          aria-controls={`error-details-${error.id}`}
                          onClick={() => toggleDetails(error.id)}
                        >
                          {expandedErrors.has(error.id) ? 'Hide details' : 'View details'}
                        </button>
                      </td>
                    </tr>
                    {expandedErrors.has(error.id) && (
                      <tr id={`error-details-${error.id}`} className="bg-theme-surface-secondary">
                        <td colSpan={7} data-label="Error details" className="rwd-table-lead px-6 py-5">
                          <div className="grid gap-5 md:grid-cols-2">
                            <dl className="space-y-3 text-sm">
                              <div>
                                <dt className="text-theme-text-muted text-xs font-semibold uppercase">Page</dt>
                                <dd className="text-theme-text-primary mt-1 font-mono text-xs break-all">
                                  {errorPage(error.context)}
                                </dd>
                              </div>
                              <div>
                                <dt className="text-theme-text-muted text-xs font-semibold uppercase">Action</dt>
                                <dd className="text-theme-text-primary mt-1">{errorAction(error.context)}</dd>
                              </div>
                              <div>
                                <dt className="text-theme-text-muted text-xs font-semibold uppercase">
                                  Failed request
                                </dt>
                                <dd className="text-theme-text-primary mt-1 font-mono text-xs break-all">
                                  {contextText(error.context, 'method') ?? ''}{' '}
                                  {contextText(error.context, 'path') ?? 'Not recorded'}
                                  {statusLabel(error.context) ? ` → ${statusLabel(error.context)}` : ''}
                                  {contextText(error.context, 'error_code')
                                    ? ` [${contextText(error.context, 'error_code')}]`
                                    : ''}
                                </dd>
                              </div>
                              {(error.eventId || contextText(error.context, 'eventId')) && (
                                <div>
                                  <dt className="text-theme-text-muted text-xs font-semibold uppercase">
                                    Related event
                                  </dt>
                                  <dd className="mt-1">
                                    <Link
                                      to={`/events/${error.eventId ?? contextText(error.context, 'eventId') ?? ''}`}
                                      className="text-blue-600 hover:underline dark:text-blue-400"
                                    >
                                      Open event
                                    </Link>
                                  </dd>
                                </div>
                              )}
                              {error.userId && (
                                <div>
                                  <dt className="text-theme-text-muted text-xs font-semibold uppercase">
                                    Affected user
                                  </dt>
                                  <dd className="text-theme-text-primary mt-1">
                                    {affectedUserLabel(error)}
                                    <span className="text-theme-text-muted block font-mono text-xs break-all">
                                      {error.userId}
                                    </span>
                                  </dd>
                                </div>
                              )}
                              {contextText(error.context, 'reference') && (
                                <div>
                                  <dt className="text-theme-text-muted text-xs font-semibold uppercase">Reference</dt>
                                  <dd className="text-theme-text-primary mt-1 font-mono break-all">
                                    {contextText(error.context, 'reference')}
                                  </dd>
                                </div>
                              )}
                              {typeof error.context.occurrences === 'number' && (
                                <div>
                                  <dt className="text-theme-text-muted text-xs font-semibold uppercase">Occurrences</dt>
                                  <dd className="text-theme-text-primary mt-1">{error.context.occurrences}</dd>
                                </div>
                              )}
                            </dl>
                            <div className="space-y-4 text-sm">
                              <div>
                                <h3 className="text-theme-text-muted text-xs font-semibold uppercase">
                                  Technical message
                                </h3>
                                <p className="text-theme-text-primary mt-1 font-mono text-xs break-words">
                                  {error.errorMessage || 'Not recorded'}
                                </p>
                              </div>
                              {error.troubleshootingSteps.length > 0 && (
                                <div>
                                  <h3 className="text-theme-text-muted text-xs font-semibold uppercase">
                                    Troubleshooting
                                  </h3>
                                  <ul className="text-theme-text-secondary mt-1 list-disc space-y-1 pl-5">
                                    {error.troubleshootingSteps.map((step) => (
                                      <li key={step}>{step}</li>
                                    ))}
                                  </ul>
                                </div>
                              )}
                              {contextText(error.context, 'traceback') && (
                                <div>
                                  <h3 className="text-theme-text-muted text-xs font-semibold uppercase">
                                    Server traceback
                                  </h3>
                                  <pre className="bg-theme-surface mt-1 max-h-64 overflow-auto rounded p-3 text-xs whitespace-pre-wrap">
                                    {contextText(error.context, 'traceback')}
                                  </pre>
                                </div>
                              )}
                              {sourceLocation(error.context) && (
                                <div>
                                  <h3 className="text-theme-text-muted text-xs font-semibold uppercase">
                                    Client source
                                  </h3>
                                  <p className="text-theme-text-primary mt-1 font-mono text-xs break-all">
                                    {sourceLocation(error.context)}
                                  </p>
                                </div>
                              )}
                              {contextText(error.context, 'userAgent') && (
                                <div>
                                  <h3 className="text-theme-text-muted text-xs font-semibold uppercase">
                                    Browser environment
                                  </h3>
                                  <p className="text-theme-text-primary mt-1 text-xs break-words">
                                    {contextText(error.context, 'userAgent')}
                                  </p>
                                </div>
                              )}
                            </div>
                          </div>
                        </td>
                      </tr>
                    )}
                  </React.Fragment>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Error Code Reference — what each LB-* support code means and how to
          resolve it, so IT can look up the code a member quotes from a toast */}
      {errorCodes.length > 0 && (
        <div className="mt-6">
          <Collapsible
            title={`Error Code Reference (${errorCodes.length} codes)`}
            className="bg-theme-surface shadow-md"
          >
            <div className="space-y-4 p-4">
              <p className="text-theme-text-secondary text-sm">
                Every error shown to a member carries a code like <span className="font-mono">LB-AUTH-002</span>. Ask
                the member for the code and look it up here. Codes in the <span className="font-mono">LB-API-*</span>{' '}
                family embed the HTTP status of a failure that has no more specific code.
              </p>
              <input
                type="search"
                value={codeSearch}
                onChange={(e) => setCodeSearch(e.target.value)}
                placeholder="Search by code or description…"
                className="form-input max-w-sm"
                aria-label="Search error codes"
              />
              <div className="overflow-x-auto">
                <table className="divide-theme-surface-border rwd-table min-w-full divide-y">
                  <thead>
                    <tr>
                      <th
                        scope="col"
                        className="text-theme-text-muted px-4 py-2 text-left text-xs font-medium tracking-wider uppercase"
                      >
                        Code
                      </th>
                      <th
                        scope="col"
                        className="text-theme-text-muted px-4 py-2 text-left text-xs font-medium tracking-wider uppercase"
                      >
                        Meaning
                      </th>
                      <th
                        scope="col"
                        className="text-theme-text-muted px-4 py-2 text-left text-xs font-medium tracking-wider uppercase"
                      >
                        How to resolve
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-theme-surface-border divide-y">
                    {errorCodes
                      .filter((entry) => {
                        const query = codeSearch.trim().toLowerCase();
                        if (!query) return true;
                        return [entry.code, entry.title, entry.description].some((text) =>
                          text.toLowerCase().includes(query)
                        );
                      })
                      .map((entry) => (
                        <tr key={entry.code} className="align-top">
                          <td data-label="Code" className="px-4 py-3 font-mono text-xs whitespace-nowrap">
                            {entry.code}
                          </td>
                          <td data-label="Meaning" className="px-4 py-3 text-sm">
                            <div className="max-w-md min-w-0">
                              <div className="text-theme-text-primary font-medium">{entry.title}</div>
                              <div className="text-theme-text-secondary mt-1 text-xs">{entry.description}</div>
                            </div>
                          </td>
                          <td data-label="How to resolve" className="px-4 py-3">
                            <ul className="text-theme-text-secondary max-w-md min-w-0 list-disc space-y-1 pl-4 text-xs">
                              {entry.resolution.map((step) => (
                                <li key={step}>{step}</li>
                              ))}
                            </ul>
                          </td>
                        </tr>
                      ))}
                  </tbody>
                </table>
              </div>
            </div>
          </Collapsible>
        </div>
      )}

      {/* Recent Errors Preview */}
      {stats && stats.recentErrors.length > 0 && filter === 'all' && (
        <div className="bg-theme-surface mt-6 rounded-lg p-6 shadow-md backdrop-blur-xs">
          <h2 className="text-theme-text-primary mb-4 text-lg font-semibold">Recent Errors</h2>
          <div className="space-y-4">
            {stats.recentErrors.map((error: ErrorLog) => (
              <div key={error.id} className="rounded-r border-l-4 border-red-500 bg-red-500/10 p-4">
                <div className="flex items-start justify-between">
                  <div>
                    <p className="text-sm font-medium text-red-900 dark:text-red-300">{error.errorType}</p>
                    <p className="mt-1 text-sm text-red-900 dark:text-red-300">{error.userMessage}</p>
                  </div>
                  <span className="text-xs text-red-900 dark:text-red-300">{formatTime(error.timestamp, tz)}</span>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};

export default ErrorMonitoringPage;
