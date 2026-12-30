/**
 * Member Audit History Page
 *
 * Shows a chronological timeline of all changes to a member's record.
 * Accessible from the admin edit page for a specific member.
 *
 * Features:
 * - Timeline-style audit log entries
 * - Event type filtering
 * - Expandable detail sections for each entry
 * - Pagination with "Load More"
 * - Severity indicators (info, warning, critical)
 */

import React, { useEffect, useState, useCallback, useRef } from 'react';
import { useParams } from 'react-router';
import { userService } from '../services/api';
import { formatCalendarDate, formatDateTime } from '../utils/dateFormatting';
import { toDisplayString } from '../utils/displayValue';
import { useTimezone } from '../hooks/useTimezone';
import type { MemberAuditLogEntry } from '../types/user';
import type { UserRoleResponse } from '../types/role';
import { AdminPageHeader } from '../components/admin/AdminPageHeader';
import { getLoadFailureMessage } from '../utils/errorHandling';

type EventTypeFilter =
  'all' | 'profile_update' | 'status_change' | 'role_change' | 'password_reset' | 'membership_change';

const EVENT_TYPE_OPTIONS: { value: EventTypeFilter; label: string }[] = [
  { value: 'all', label: 'All Events' },
  { value: 'profile_update', label: 'Profile Updates' },
  { value: 'status_change', label: 'Status Changes' },
  { value: 'role_change', label: 'Role Changes' },
  { value: 'password_reset', label: 'Password Resets' },
  // No "Logins" option: this endpoint only returns member-management events,
  // and a sign-in is not one of them — the entry could never match anything,
  // filter bug or not. Logins are in the security audit log.
  { value: 'membership_change', label: 'Membership Changes' },
];

/** Event-data keys the expanded panel does not print.
 *
 *  Every one of them is the raw id of somebody the row already names — the
 *  member whose page this is, and the "by <username>" on the entry itself. The
 *  panel dumped `event_data` verbatim, so opening an entry showed two
 *  36-character UUIDs and no fact the reader did not already have. */
const HIDDEN_EVENT_DATA_KEYS = new Set([
  'updated_user_id',
  'updated_by',
  'target_user_id',
  'viewed_user_id',
  'deleted_user_id',
  'new_user_id',
  'changed_by_user_id',
  'user_id',
]);

const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Whether a value is a record's raw id, or a list of them, which names
 * nothing to the reader. */
const isOnlyIds = (value: unknown): boolean =>
  Array.isArray(value) ? value.length > 0 && value.every(isOnlyIds) : typeof value === 'string' && ID.test(value);

/** A time or a date as the backend stores it inside event data. */
const STORED_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/;
const STORED_DATE = /^\d{4}-\d{2}-\d{2}$/;

const SEVERITY_STYLES: Record<string, { dot: string; label: string }> = {
  info: { dot: 'bg-blue-500', label: 'Info' },
  warning: { dot: 'bg-yellow-500', label: 'Warning' },
  critical: { dot: 'bg-red-500', label: 'Critical' },
};

export const MemberAuditHistoryPage: React.FC = () => {
  const { userId } = useParams<{ userId: string }>();
  const tz = useTimezone();

  const [user, setUser] = useState<UserRoleResponse | null>(null);
  const [entries, setEntries] = useState<MemberAuditLogEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [page, setPage] = useState(1);
  const [hasMore, setHasMore] = useState(true);
  const [eventTypeFilter, setEventTypeFilter] = useState<EventTypeFilter>('all');
  const [expandedEntryIds, setExpandedEntryIds] = useState<Set<number>>(new Set());

  // Numbers each history load so only the latest one writes. A Load More
  // still in flight when the filter changed answered after the filtered list,
  // appended the old filter's entries under the new one and moved the page on,
  // so the next Load More skipped a page of the filtered list (SEC9-F1).
  const latestLoadRef = useRef(0);

  const fetchAuditHistory = useCallback(
    async (pageNum: number, eventType: EventTypeFilter, append: boolean): Promise<boolean> => {
      if (!userId) return false;
      const load = ++latestLoadRef.current;

      try {
        if (append) {
          setLoadingMore(true);
        } else {
          setLoading(true);
        }
        setError(null);

        const filterValue = eventType === 'all' ? undefined : eventType;
        const data = await userService.getMemberAuditHistory(userId, pageNum, filterValue);
        if (load !== latestLoadRef.current) return false;

        if (append) {
          setEntries((prev) => [...prev, ...data]);
        } else {
          setEntries(data);
        }

        // If fewer than 50 results returned, there are no more pages
        setHasMore(data.length >= 50);
        return true;
      } catch (err: unknown) {
        if (load !== latestLoadRef.current) return false;
        setError(getLoadFailureMessage(err, 'audit history'));
        return false;
      } finally {
        if (load === latestLoadRef.current) {
          setLoading(false);
          setLoadingMore(false);
        }
      }
    },
    [userId]
  );

  // The header needs only the member's name, so it is read from
  // `GET /users/{id}/roles` — org-scoped, open to `members.manage` (which the
  // history endpoint already demands), and it writes no audit entry. The full
  // profile (`getUserWithRoles`) is deliberately NOT used here: it records a
  // "Member profile viewed" entry on every call, so each visit to this page
  // added a row to the very history it shows, and the owner has ruled such
  // view entries out for this page.
  //
  // Loaded once per member, never per filter. The ref holds it to one call
  // under StrictMode, whose dev-only re-run of effects would otherwise read
  // it twice; it is compared on arrival so a response for a member navigated
  // away from is dropped.
  const requestedUserIdRef = useRef<string | null>(null);
  useEffect(() => {
    if (!userId || requestedUserIdRef.current === userId) return;
    requestedUserIdRef.current = userId;

    setUser(null);
    setLoading(true);
    setError(null);
    userService
      .getUserRoles(userId)
      .then((userData) => {
        if (requestedUserIdRef.current !== userId) return;
        // The history is fetched only once a member with an id has loaded, so
        // a body without one (a captive portal's 200) left this page on its
        // spinner for good: nothing ever cleared the loading state.
        if (!userData?.user_id) {
          setError('Unable to load member information.');
          setLoading(false);
          return;
        }
        setUser(userData);
      })
      .catch(() => {
        if (requestedUserIdRef.current !== userId) return;
        setError('Unable to load member information.');
        setLoading(false);
      });
  }, [userId]);

  // The history itself is fetched here alone. It used to be fetched by the
  // effect above as well, so every visit read it twice.
  const loadedUserId = user?.user_id;
  useEffect(() => {
    if (!loadedUserId) return;

    setPage(1);
    setExpandedEntryIds(new Set());
    void fetchAuditHistory(1, eventTypeFilter, false);
  }, [eventTypeFilter, fetchAuditHistory, loadedUserId]);

  // The page advances only once its entries are in: advanced before a fetch
  // that failed, the next click asked for the page after and skipped 50
  // entries of a trail read as complete.
  const handleLoadMore = async () => {
    const nextPage = page + 1;
    if (await fetchAuditHistory(nextPage, eventTypeFilter, true)) setPage(nextPage);
  };

  const toggleEntryExpanded = (entryId: number) => {
    setExpandedEntryIds((prev) => {
      const next = new Set(prev);
      if (next.has(entryId)) {
        next.delete(entryId);
      } else {
        next.add(entryId);
      }
      return next;
    });
  };

  const getSeverityStyle = (severity: string): { dot: string; label: string } => {
    return SEVERITY_STYLES[severity] ?? { dot: 'bg-blue-500', label: 'Info' };
  };

  const formatEventDataKey = (key: string): string => {
    return key.replace(/_/g, ' ').replace(/\b\w/g, (char) => char.toUpperCase());
  };

  const formatEventDataValue = (value: unknown): string => {
    if (value === null || value === undefined) return 'N/A';
    if (typeof value === 'boolean') return value ? 'Yes' : 'No';
    if (Array.isArray(value)) return value.map(formatEventDataValue).join(', ') || 'None';
    if (typeof value === 'object') {
      return (
        Object.entries(value)
          .map(([key, inner]) => `${formatEventDataKey(key)}: ${formatEventDataValue(inner)}`)
          .join('; ') || 'None'
      );
    }
    if (typeof value === 'string' && STORED_TIME.test(value)) return formatDateTime(value, tz);
    if (typeof value === 'string' && STORED_DATE.test(value)) return formatCalendarDate(value);
    return toDisplayString(value);
  };

  // A tertiary page: its parent is the member's edit screen, which no URL
  // prefix of /members/admin/history/:id names, so the trail is written out.
  const trail = [
    { label: 'Members', path: '/members' },
    { label: 'Members Administration', path: '/members/admin' },
    { label: user ? user.full_name || user.username : 'Edit Member', path: `/members/admin/edit/${userId ?? ''}` },
  ];

  if (loading) {
    return (
      <div className="min-h-screen">
        <div data-page-main className="max-w-4xl px-4 py-8 sm:px-6 lg:px-8">
          <div className="flex h-64 items-center justify-center">
            <div className="text-theme-text-primary">Loading audit history...</div>
          </div>
        </div>
      </div>
    );
  }

  if (error && !user) {
    return (
      <div className="min-h-screen">
        <div data-page-main className="max-w-4xl px-4 py-8 sm:px-6 lg:px-8">
          <AdminPageHeader title="Audit History" breadcrumbs={trail} className="mb-6" />
          <div className="rounded-lg border border-red-500/50 bg-red-500/10 p-4">
            <p role="alert" className="text-sm text-red-700 dark:text-red-400">
              {error}
            </p>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen">
      <div data-page-main className="max-w-4xl px-4 py-8 sm:px-6 lg:px-8">
        <AdminPageHeader
          title="Audit History"
          description={user ? user.full_name || user.username : undefined}
          breadcrumbs={trail}
          className="mb-6"
        />

        {/* Filter Bar */}
        <div className="bg-theme-surface mb-6 rounded-lg p-4 shadow-sm backdrop-blur-xs">
          <div className="flex items-center gap-3">
            <label htmlFor="event-type-filter" className="text-theme-text-secondary text-sm whitespace-nowrap">
              Filter by:
            </label>
            <select
              id="event-type-filter"
              value={eventTypeFilter}
              onChange={(e) => setEventTypeFilter(e.target.value as EventTypeFilter)}
              className="form-input bg-theme-surface-secondary px-3 text-sm"
            >
              {EVENT_TYPE_OPTIONS.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
          </div>
        </div>

        {/* Error banner (non-fatal, when user is loaded but entries failed) */}
        {error && (
          <div className="mb-6 rounded-lg border border-red-500/50 bg-red-500/10 p-4" role="alert">
            <p className="text-sm text-red-700 dark:text-red-400">{error}</p>
            {/* A failed Load More keeps its own button; a failed first load
                had nothing to press but leaving the page. */}
            {entries.length === 0 && (
              <button
                type="button"
                onClick={() => void fetchAuditHistory(1, eventTypeFilter, false)}
                className="btn-secondary mt-3 text-sm"
              >
                Try again
              </button>
            )}
          </div>
        )}

        {/* Timeline List */}
        {/* A failed load does not know there is no history. */}
        {entries.length === 0 && !loading && error ? null : entries.length === 0 && !loading ? (
          <div className="card p-6">
            <div className="py-12 text-center">
              <div className="text-theme-text-muted mb-4 text-4xl">&#128221;</div>
              <p className="text-theme-text-primary mb-2 text-lg font-semibold">No audit history found</p>
              <p className="text-theme-text-muted text-sm">
                {eventTypeFilter !== 'all'
                  ? 'No events match this filter. Clear the filter to see the full history.'
                  : 'There are no recorded changes for this member yet.'}
              </p>
              {eventTypeFilter !== 'all' && (
                <button
                  onClick={() => setEventTypeFilter('all')}
                  className="mt-4 text-sm text-blue-700 hover:text-blue-800 dark:text-blue-400 dark:hover:text-blue-300"
                >
                  Clear filter
                </button>
              )}
            </div>
          </div>
        ) : (
          <div className="space-y-0">
            {entries.map((entry, index) => {
              const severityStyle = getSeverityStyle(entry.severity);
              const isExpanded = expandedEntryIds.has(entry.id);
              const shownEventData = Object.entries(entry.event_data ?? {}).filter(
                ([key, value]) => !HIDDEN_EVENT_DATA_KEYS.has(key) && !isOnlyIds(value)
              );
              const hasEventData = shownEventData.length > 0;
              const isLast = index === entries.length - 1;

              return (
                <div key={entry.id} className="relative flex gap-4">
                  {/* Timeline connector */}
                  <div className="flex flex-col items-center">
                    <div
                      className={`mt-5 h-3 w-3 shrink-0 rounded-full ${severityStyle.dot}`}
                      title={severityStyle.label}
                    />
                    {!isLast && <div className="bg-theme-surface-border min-h-[24px] w-0.5 flex-1" />}
                  </div>

                  {/* Entry Card */}
                  <div className="mb-4 flex-1">
                    <div className="bg-theme-surface rounded-lg p-4 shadow-sm backdrop-blur-xs">
                      <div className="flex items-start justify-between gap-4">
                        <div className="min-w-0 flex-1">
                          <p className="text-theme-text-primary text-sm font-medium">{entry.description}</p>
                          <div className="mt-1 flex flex-wrap items-center gap-x-4 gap-y-1">
                            <span className="text-theme-text-muted text-sm">{formatDateTime(entry.timestamp, tz)}</span>
                            {entry.changed_by_username && (
                              <span className="text-theme-text-secondary text-sm">by {entry.changed_by_username}</span>
                            )}
                            <span
                              className={`inline-flex items-center gap-1 text-xs font-medium ${
                                entry.severity === 'critical'
                                  ? 'text-red-700 dark:text-red-400'
                                  : entry.severity === 'warning'
                                    ? 'text-yellow-700 dark:text-yellow-400'
                                    : 'text-blue-700 dark:text-blue-400'
                              }`}
                            >
                              <span className={`inline-block h-1.5 w-1.5 rounded-full ${severityStyle.dot}`} />
                              {severityStyle.label}
                            </span>
                          </div>
                        </div>

                        {hasEventData && (
                          <button
                            onClick={() => toggleEntryExpanded(entry.id)}
                            className="text-theme-text-muted hover:text-theme-text-primary touch-target-phone shrink-0 text-sm"
                            aria-expanded={isExpanded}
                            aria-label={isExpanded ? 'Collapse details' : 'Expand details'}
                          >
                            {isExpanded ? '▲ Hide' : '▼ Details'}
                          </button>
                        )}
                      </div>

                      {/* Expandable Details */}
                      {isExpanded && hasEventData && (
                        <div className="border-theme-surface-border mt-3 border-t pt-3">
                          <p className="text-theme-text-muted mb-2 text-xs font-medium tracking-wider uppercase">
                            Event Data
                          </p>
                          <div className="grid grid-cols-1 gap-x-6 gap-y-2 sm:grid-cols-2">
                            {shownEventData.map(([key, value]) => (
                              <div key={key} className="flex flex-col">
                                <span className="text-theme-text-muted text-xs">{formatEventDataKey(key)}</span>
                                <span className="text-theme-text-secondary text-sm wrap-break-word">
                                  {formatEventDataValue(value)}
                                </span>
                              </div>
                            ))}
                          </div>
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}

            {/* Load More Button */}
            {hasMore && (
              <div className="flex justify-center pt-4 pb-2">
                <button
                  onClick={() => void handleLoadMore()}
                  disabled={loadingMore}
                  className="btn-info rounded-md text-sm font-medium"
                >
                  {loadingMore ? 'Loading...' : 'Load More'}
                </button>
              </div>
            )}
          </div>
        )}

        {/* Record count */}
        {entries.length > 0 && (
          <div className="text-theme-text-muted mt-4 text-right text-sm">
            Showing {entries.length} {entries.length === 1 ? 'entry' : 'entries'}
          </div>
        )}
      </div>
    </div>
  );
};

export default MemberAuditHistoryPage;
