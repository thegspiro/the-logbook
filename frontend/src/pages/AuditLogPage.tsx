/**
 * Audit Log Admin Page
 *
 * Read-only view over the tamper-proof audit log for admins
 * (`audit.view`). Surfaces who changed what, when — the answer to
 * "what's the chain of custody for this record" that compliance
 * regimes ask about. Org-scoped on the backend.
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ShieldCheck, Search, AlertTriangle, AlertCircle, Info, RefreshCw, Download } from 'lucide-react';
import toast from 'react-hot-toast';
import {
  auditLogService,
  type AuditLogEntry,
  type AuditLogFilters,
  type AuditLogStats,
  type AuditSeverity,
} from '../services/api';
import { useTimezone } from '../hooks/useTimezone';
import { formatDateTime, getTodayLocalDate } from '../utils/dateFormatting';
import { getErrorMessage } from '../utils/errorHandling';
import { saveBlob } from '../utils/saveBlob';
import { useAuthStore } from '../stores/authStore';
import { Pagination, EmptyState, SkeletonText } from '../components/ux';
import { AdminPageHeader } from '../components/admin/AdminPageHeader';
import { DEFAULT_PAGE_SIZE, PAGE_SIZE_OPTIONS } from '../constants/config';
import { StatGrid } from '@/components/ux/StatGrid';

const SEVERITY_BADGE: Record<AuditSeverity, string> = {
  info: 'bg-blue-500/15 text-blue-700 dark:text-blue-300 border-blue-500/30',
  // amber-800, not amber-700: the tint blends to #fef0da over white, where
  // amber-700 measures 4.47:1 — under the 4.5:1 floor by a hair, on a 12px
  // badge. The blue and red rows clear it at -700 (5.64:1, 5.32:1) and stay.
  warning: 'bg-amber-500/15 text-amber-800 dark:text-amber-300 border-amber-500/30',
  critical: 'bg-red-500/15 text-red-700 dark:text-red-300 border-red-500/30',
};

/**
 * Who an entry with no acting member is attributed to. A refused sign-in is
 * audited with the member it matched, or none when the name matched no
 * account, so an actor-less authentication entry is someone outside, not the
 * server; everything else with no actor is the system's own work.
 */
const noActorLabel = (entry: AuditLogEntry): string =>
  entry.event_category === 'authentication' ? 'no matching account' : 'system';

const SEVERITY_ICON: Record<AuditSeverity, React.ReactNode> = {
  info: <Info className="h-3.5 w-3.5" aria-hidden="true" />,
  warning: <AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" />,
  critical: <AlertCircle className="h-3.5 w-3.5" aria-hidden="true" />,
};

const inputClass = 'form-input px-3 text-sm focus:ring-red-500';

const AuditLogPage: React.FC = () => {
  const tz = useTimezone();
  // The export route requires audit.export, which audit.view (this page's
  // gate) does not imply; offered without it, the button could only fail.
  const canExport = useAuthStore((state) => state.checkPermission('audit.export'));
  const [exporting, setExporting] = useState(false);
  const [entries, setEntries] = useState<AuditLogEntry[]>([]);
  const [stats, setStats] = useState<AuditLogStats | null>(null);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [expandedId, setExpandedId] = useState<number | null>(null);

  const [search, setSearch] = useState('');
  const [searchInput, setSearchInput] = useState('');
  const [severity, setSeverity] = useState<AuditSeverity | ''>('');
  const [category, setCategory] = useState<string>('');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState<number>(DEFAULT_PAGE_SIZE);

  const filters = useMemo<AuditLogFilters>(
    () => ({
      search: search || undefined,
      severity: severity || undefined,
      event_category: category || undefined,
      skip: (page - 1) * pageSize,
      limit: pageSize,
    }),
    [search, severity, category, page, pageSize]
  );

  // Numbers each load; only the latest may write. A filter or page change
  // starts a load while the last is in flight, and a slower earlier answer
  // would otherwise put the unfiltered log under the filter just chosen.
  const loadRequest = useRef(0);

  // Reading the log writes a row at the top of it, so pages counted from the
  // live top repeat an entry and the total rises on every page turn. The first
  // load of a list fixes where it ends and its other pages are read behind
  // that. A new search or filter is a new list, and Refresh starts one too.
  const listKey = JSON.stringify([search, severity, category]);
  const anchor = useRef<{ listKey: string; id: number } | null>(null);

  const load = useCallback(async () => {
    const request = ++loadRequest.current;
    setLoading(true);
    setError(null);
    try {
      const [list, statsData] = await Promise.all([
        auditLogService.list({
          ...filters,
          up_to_id: anchor.current?.listKey === listKey ? anchor.current.id : undefined,
        }),
        auditLogService.getStats(),
      ]);
      if (request !== loadRequest.current) return;
      // `api.get<T>` asserts the wire format rather than verifying it, so a
      // response that is merely well-formed JSON — a captive portal on station
      // Wi-Fi, a proxy error page, an endpoint mid-rename — arrives typed as
      // AuditLogStats with every field undefined, and reading it unchecked took
      // the page down through the ErrorBoundary.
      //
      // Rejected rather than emptied. Substituting `[]` and `{}` would render
      // "No audit events found" over a broken endpoint, which tells an
      // administrator the security log is clear at the moment it cannot be
      // read — the one wrong answer this page must never give. Throwing puts
      // the failure in the error state below, where it stays visible.
      // `total` is checked with `logs`, not defaulted to 0 beside it: Pagination
      // renders nothing at `totalItems === 0`, so a response carrying a valid
      // first page with a missing count would show page 1 and make every later
      // page unreachable — a quieter version of the same wrong answer.
      if (!Array.isArray(list?.logs) || typeof list.total !== 'number') {
        throw new Error('The audit log service returned an unexpected response.');
      }
      // The maps are checked for being objects, not merely truthy: a string or
      // an array is truthy and reaches `Object.entries` as something that
      // renders nothing. `total` is checked for the same reason `list.total` is
      // — it is the "Total events" figure, and a missing one renders as blank
      // beside a populated table, which reads as "the log is fine" rather than
      // as a failure.
      const isMap = (value: unknown) => typeof value === 'object' && value !== null && !Array.isArray(value);
      if (!isMap(statsData?.by_category) || !isMap(statsData?.by_severity) || typeof statsData?.total !== 'number') {
        throw new Error('The audit log statistics service returned an unexpected response.');
      }
      anchor.current = { listKey, id: list.anchor_id };
      setEntries(list.logs);
      setTotal(list.total);
      setStats(statsData);
    } catch (err) {
      if (request !== loadRequest.current) return;
      setError(getErrorMessage(err, 'Failed to load audit log'));
    }
    setLoading(false);
  }, [filters, listKey]);

  useEffect(() => {
    void load();
  }, [load]);

  const refresh = () => {
    anchor.current = null;
    void load();
  };

  const handleSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setPage(1);
    setSearch(searchInput.trim());
  };

  // The dropdowns apply on change, but the search box waits for Apply so a
  // half-typed term does not fire a query per keystroke. Apply is enabled only
  // while the box holds something other than the search already shown, and
  // the cue says so, so an unapplied term is never mistaken for the results.
  const searchUnapplied = searchInput.trim() !== search;

  const resetFilters = () => {
    setSearchInput('');
    setSearch('');
    setSeverity('');
    setCategory('');
    setPage(1);
  };

  const categories = stats ? Object.keys(stats.by_category) : [];

  const handleExport = async () => {
    setExporting(true);
    try {
      const blob = await auditLogService.downloadExport({
        severity: severity || undefined,
        event_category: category || undefined,
      });
      saveBlob(blob, `audit-log-${getTodayLocalDate(tz)}.json`);
      // The export route has no free-text search, so a search shown on screen
      // is not in the file; saying so keeps the file from being read as the
      // filtered list.
      toast.success(
        search
          ? 'Audit log exported. The search box does not apply to exports; severity and category do.'
          : 'Audit log exported.'
      );
    } catch (err) {
      toast.error(getErrorMessage(err, 'Could not export the audit log'));
    } finally {
      setExporting(false);
    }
  };

  return (
    <div className="mx-auto min-h-screen max-w-7xl p-4 sm:p-6">
      <AdminPageHeader
        title="Audit Log"
        description="A tamper-evident record of administrative and security events in your organization."
        className="mb-6"
        actions={
          <>
            {canExport && (
              <button
                type="button"
                onClick={() => void handleExport()}
                disabled={exporting}
                className="btn-secondary btn-md inline-flex items-center gap-1.5 text-sm"
              >
                <Download className="h-4 w-4" aria-hidden="true" />
                {exporting ? 'Exporting…' : 'Export'}
              </button>
            )}
            <button
              onClick={refresh}
              className="btn-secondary btn-md inline-flex items-center gap-1.5 text-sm"
              aria-label="Refresh audit log"
            >
              <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />
              Refresh
            </button>
          </>
        }
      />

      {/* Stats. Drawn while they load, placeholders where the figures go:
          appearing with them pushed the filters and the log ~190px down. */}
      {(stats || loading) && (
        <StatGrid columns={4} className="mb-6">
          <div className="card p-4">
            <p className="text-theme-text-muted text-xs font-medium uppercase">Total events</p>
            <p className="text-theme-text-primary mt-1 text-2xl font-bold sm:text-3xl">
              {stats ? stats.total : <SkeletonText className="w-10" />}
            </p>
          </div>
          <div className="card p-4">
            <p className="text-theme-text-muted text-xs font-medium uppercase">Critical</p>
            <p className="mt-1 text-2xl font-bold text-red-700 sm:text-3xl dark:text-red-400">
              {stats ? (stats.by_severity.critical ?? 0) : <SkeletonText className="w-10" />}
            </p>
          </div>
          <div className="card p-4">
            <p className="text-theme-text-muted text-xs font-medium uppercase">Warnings</p>
            <p className="mt-1 text-2xl font-bold text-amber-700 sm:text-3xl dark:text-amber-400">
              {stats ? (stats.by_severity.warning ?? 0) : <SkeletonText className="w-10" />}
            </p>
          </div>
          <div className="card p-4">
            <p className="text-theme-text-muted text-xs font-medium uppercase">Info</p>
            <p className="mt-1 text-2xl font-bold text-blue-700 sm:text-3xl dark:text-blue-400">
              {stats ? (stats.by_severity.info ?? 0) : <SkeletonText className="w-10" />}
            </p>
          </div>
        </StatGrid>
      )}

      {/* Filters */}
      <form
        onSubmit={handleSearchSubmit}
        className="card mb-4 grid grid-cols-1 gap-3 p-3 sm:grid-cols-2 sm:p-4 lg:grid-cols-4"
      >
        <div>
          <div className="relative">
            <Search
              className="text-theme-text-muted absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2"
              aria-hidden="true"
            />
            <input
              type="search"
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              placeholder="Search username or event type"
              className={`${inputClass} pl-9`}
              aria-label="Search audit log"
              aria-describedby={searchUnapplied ? 'audit-search-unapplied' : undefined}
            />
          </div>
          {searchUnapplied && (
            <p id="audit-search-unapplied" role="status" className="text-theme-text-secondary mt-1 text-xs">
              Not applied yet — press Enter or Apply to search.
            </p>
          )}
        </div>
        <select
          value={severity}
          onChange={(e) => {
            setPage(1);
            setSeverity((e.target.value as AuditSeverity | '') || '');
          }}
          className={inputClass}
          aria-label="Filter by severity"
        >
          <option value="">All severities</option>
          <option value="info">Info</option>
          <option value="warning">Warning</option>
          <option value="critical">Critical</option>
        </select>
        <select
          value={category}
          onChange={(e) => {
            setPage(1);
            setCategory(e.target.value);
          }}
          className={inputClass}
          aria-label="Filter by category"
        >
          <option value="">All categories</option>
          {categories.map((c) => (
            <option key={c} value={c}>
              {c}
            </option>
          ))}
        </select>
        <div className="flex items-center gap-2">
          <button type="submit" disabled={!searchUnapplied} className="btn-primary flex-1 text-sm">
            Apply
          </button>
          <button type="button" onClick={resetFilters} className="btn-secondary btn-md text-sm">
            Reset
          </button>
        </div>
      </form>

      {/* Table */}
      {error ? (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-red-500/30 bg-red-500/10 p-4 text-sm text-red-700 dark:text-red-300"
        >
          <p className="min-w-0">{error}</p>
          <button type="button" onClick={refresh} className="btn-secondary btn-md text-sm">
            Try again
          </button>
        </div>
      ) : loading && entries.length === 0 ? (
        <div className="card text-theme-text-muted p-12 text-center">Loading audit log…</div>
      ) : entries.length === 0 ? (
        <div className="card">
          <EmptyState
            icon={ShieldCheck}
            title="No audit events found"
            description={
              search || severity || category
                ? 'Try removing or relaxing a filter.'
                : 'No audit events have been recorded for your organization yet.'
            }
            actions={
              search || severity || category
                ? [{ label: 'Clear filters', onClick: resetFilters, variant: 'secondary' }]
                : undefined
            }
          />
        </div>
      ) : (
        <>
          <div className="space-y-3 md:hidden" aria-label="Audit events">
            {entries.map((entry) => {
              const sev = entry.severity;
              const expanded = expandedId === entry.id;
              return (
                <article key={entry.id} className="card overflow-hidden">
                  <button
                    type="button"
                    className="min-h-11 w-full p-4 text-left"
                    onClick={() => setExpandedId(expanded ? null : entry.id)}
                    aria-expanded={expanded}
                  >
                    <span className="flex items-start justify-between gap-3">
                      <span className="text-theme-text-primary font-mono text-sm font-medium break-all">
                        {entry.event_type}
                      </span>
                      {sev && (
                        <span
                          className={`inline-flex shrink-0 items-center gap-1 rounded-full border px-2 py-0.5 text-xs font-medium uppercase ${SEVERITY_BADGE[sev]}`}
                        >
                          {SEVERITY_ICON[sev]} {sev}
                        </span>
                      )}
                    </span>
                    <span className="text-theme-text-secondary mt-3 grid gap-1 text-sm">
                      <span>{entry.timestamp ? formatDateTime(entry.timestamp, tz) : '—'}</span>
                      <span>
                        {entry.username || noActorLabel(entry)} · {entry.event_category}
                      </span>
                    </span>
                  </button>
                  {expanded && (
                    <pre className="bg-theme-surface-secondary text-theme-text-secondary overflow-x-auto border-t p-4 font-mono text-xs whitespace-pre-wrap">
                      {JSON.stringify(entry.event_data, null, 2)}
                    </pre>
                  )}
                </article>
              );
            })}
          </div>
          <div
            className="card rwd-table-container hidden overflow-x-auto md:block"
            tabIndex={0}
            role="region"
            aria-label="Audit log entries"
          >
            <table className="rwd-table rwd-table-xwide w-full">
              <thead className="bg-theme-surface-secondary text-theme-text-muted text-left text-xs font-medium uppercase">
                <tr>
                  <th scope="col" className="px-4 py-3">
                    When
                  </th>
                  <th scope="col" className="px-4 py-3">
                    Severity
                  </th>
                  <th scope="col" className="px-4 py-3">
                    Event
                  </th>
                  <th scope="col" className="hidden px-4 py-3 md:table-cell">
                    Category
                  </th>
                  <th scope="col" className="px-4 py-3">
                    User
                  </th>
                  <th scope="col" className="hidden px-4 py-3 lg:table-cell">
                    IP
                  </th>
                </tr>
              </thead>
              <tbody className="divide-theme-surface-border divide-y">
                {entries.map((entry) => {
                  const sev = entry.severity;
                  const expanded = expandedId === entry.id;
                  return (
                    <React.Fragment key={entry.id}>
                      {/* The row stays clickable for a mouse; the button in the Event
                          cell is what a keyboard reaches and what announces the
                          expanded state (W75: a bare <tr onClick> had no tab stop). */}
                      <tr
                        className="hover:bg-theme-surface-hover cursor-pointer"
                        onClick={() => setExpandedId(expanded ? null : entry.id)}
                      >
                        <td data-label="When" className="text-theme-text-secondary px-4 py-3 text-sm">
                          {/* The row click is a pointer convenience; this button is
                              what a keyboard or screen-reader user operates. */}
                          <button
                            type="button"
                            aria-expanded={expanded}
                            aria-label={`${expanded ? 'Hide' : 'Show'} details for ${entry.event_type}`}
                            className="touch:min-h-11 touch:min-w-11 text-left"
                            onClick={(e) => {
                              e.stopPropagation();
                              setExpandedId(expanded ? null : entry.id);
                            }}
                          >
                            {entry.timestamp ? formatDateTime(entry.timestamp, tz) : '—'}
                          </button>
                        </td>
                        <td data-label="Severity" className="px-4 py-3">
                          {sev && (
                            <span
                              className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-xs font-medium uppercase ${SEVERITY_BADGE[sev]}`}
                            >
                              {SEVERITY_ICON[sev]}
                              {sev}
                            </span>
                          )}
                        </td>
                        <td data-label="Event" className="text-theme-text-primary px-4 py-3 font-mono text-sm">
                          <button
                            type="button"
                            aria-expanded={expanded}
                            aria-controls={`audit-entry-${entry.id}`}
                            onClick={(e) => {
                              e.stopPropagation();
                              setExpandedId(expanded ? null : entry.id);
                            }}
                            className="touch:min-h-11 text-left hover:underline"
                          >
                            {entry.event_type}
                          </button>
                        </td>
                        <td
                          data-label="Category"
                          className="text-theme-text-secondary hidden px-4 py-3 text-sm md:table-cell"
                        >
                          {entry.event_category}
                        </td>
                        <td data-label="User" className="text-theme-text-secondary px-4 py-3 text-sm">
                          {entry.username || (
                            <span className="text-theme-text-muted italic">{noActorLabel(entry)}</span>
                          )}
                        </td>
                        <td
                          data-label="IP"
                          className="text-theme-text-muted hidden px-4 py-3 font-mono text-sm break-all lg:table-cell"
                        >
                          {entry.ip_address || '—'}
                        </td>
                      </tr>
                      {expanded && (
                        <tr id={`audit-entry-${entry.id}`} className="bg-theme-surface-secondary">
                          <td colSpan={6} data-label="Details" className="rwd-table-lead px-4 py-3">
                            <pre className="text-theme-text-secondary font-mono text-xs whitespace-pre-wrap">
                              {JSON.stringify(entry.event_data, null, 2)}
                            </pre>
                          </td>
                        </tr>
                      )}
                    </React.Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
        </>
      )}

      {/* Pagination */}
      {(entries.length > 0 || page > 1) && (
        <Pagination
          currentPage={page}
          totalItems={total}
          pageSize={pageSize}
          onPageChange={setPage}
          onPageSizeChange={(size) => {
            setPageSize(size);
            setPage(1);
          }}
          pageSizeOptions={[...PAGE_SIZE_OPTIONS]}
          className="mt-4"
        />
      )}
    </div>
  );
};

export default AuditLogPage;
