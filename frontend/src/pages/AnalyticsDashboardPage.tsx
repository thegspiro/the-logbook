import React, { useState, useEffect, useCallback, useRef } from 'react';
import { useParams } from 'react-router';
import { analyticsService, type QRCodeMetrics } from '../services/analytics';
import { useTimezone } from '../hooks/useTimezone';
import { SkeletonText } from '../components/ux';
import { eventService } from '../services/api';
import { QrCode } from 'lucide-react';
import { EventsPageHeader } from '../components/events/EventsPageHeader';
import { AdminPageHeader } from '../components/admin/AdminPageHeader';
import { getTodayLocalDate } from '../utils/dateFormatting';
import { saveBlob } from '../utils/saveBlob';
import { getErrorMessage } from '../utils/errorHandling';
import toast from 'react-hot-toast';
import { StatGrid } from '../components/ux/StatGrid';

/** The reasons a self-check-in is refused (qr_check_in_analytics.FAILURE_REASONS). */
const FAILURE_LABELS: Record<string, string> = {
  not_open_yet: 'Check-in was not open yet',
  closed: 'Check-in had closed',
  event_cancelled: 'The event was cancelled',
  attendance_locked: 'Attendance was locked',
  unknown: 'Reason not recorded',
};

/** "45s", then "2m 5s", then "1h 10m": a scan made before check-in opened can wait hours. */
const formatWait = (seconds: number): string => {
  const whole = Math.round(seconds);
  if (whole < 60) return `${seconds}s`;
  if (whole < 3600) return `${Math.floor(whole / 60)}m ${whole % 60}s`;
  const minutes = Math.round(whole / 60);
  return `${Math.floor(minutes / 60)}h ${minutes % 60}m`;
};

/**
 * Analytics Dashboard
 *
 * Displays QR code check-in analytics and metrics.
 * Can show metrics for a specific event or overall platform metrics.
 * Data is fetched from the backend API.
 */
// `embedded` is the Events Administration tab, whose hub frame already supplies
// the page's side gutter; the standalone routes keep their own padding.
const AnalyticsDashboardPage: React.FC<{ embedded?: boolean }> = ({ embedded = false }) => {
  const shellPadding = embedded ? 'py-6' : 'p-6';
  const { id: eventId } = useParams<{ id?: string }>();
  const tz = useTimezone();
  const [metrics, setMetrics] = useState<QRCodeMetrics | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  // The event's name for the trail. Fetched once, apart from the metrics, which
  // refresh every ten seconds and carry no name; a failure leaves "Event".
  const [eventTitle, setEventTitle] = useState<string | null>(null);

  useEffect(() => {
    if (!eventId || embedded) return;
    let cancelled = false;
    eventService
      .getEvent(eventId)
      .then((event) => {
        if (!cancelled) setEventTitle(event.title);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [eventId, embedded]);

  // A failed ten-second refresh keeps the figures already shown and says so;
  // only a failed first load is the error page.
  const [refreshFailed, setRefreshFailed] = useState(false);
  const hasMetrics = useRef(false);
  // One request at a time per scope, and only the newest may land: a slow
  // refresh overlapping the next poll could otherwise answer out of order.
  const inFlightFor = useRef<string | null>(null);
  const requestSeq = useRef(0);
  const loadedScope = useRef<string | null>(null);
  const scopeKey = eventId ?? '';

  const loadMetrics = useCallback(async () => {
    if (inFlightFor.current === scopeKey) return;
    inFlightFor.current = scopeKey;
    // Another event's figures are not this one's to keep through a failure.
    if (loadedScope.current !== scopeKey) {
      loadedScope.current = scopeKey;
      hasMetrics.current = false;
      setMetrics(null);
      setRefreshFailed(false);
    }
    const request = ++requestSeq.current;
    setLoading(true);
    try {
      const data = eventId
        ? await analyticsService.getEventMetrics(eventId)
        : await analyticsService.getOverallMetrics();
      if (request !== requestSeq.current) return;
      setMetrics(data);
      hasMetrics.current = true;
      setError(null);
      setRefreshFailed(false);
    } catch (err: unknown) {
      if (request !== requestSeq.current) return;
      if (hasMetrics.current) {
        setRefreshFailed(true);
      } else {
        setError(getErrorMessage(err, 'Could not load analytics.'));
      }
    } finally {
      if (request === requestSeq.current) {
        inFlightFor.current = null;
        setLoading(false);
      }
    }
  }, [eventId, scopeKey]);

  useEffect(() => {
    void loadMetrics();
    const interval = setInterval(() => {
      if (!document.hidden) void loadMetrics();
    }, 10000); // Refresh every 10 seconds

    return () => clearInterval(interval);
  }, [loadMetrics]);

  const exportData = async () => {
    let dataStr: string;
    try {
      dataStr = await analyticsService.exportAnalytics(eventId);
    } catch (err: unknown) {
      // Nothing is saved: a stand-in file looked like an export with no data.
      toast.error(getErrorMessage(err, 'Could not export analytics.'));
      return;
    }
    // Named by the department's date: the UTC timestamp put tomorrow's date
    // (and colons, which some systems refuse) in the file name.
    saveBlob(
      new Blob([dataStr], { type: 'application/json' }),
      `analytics-${eventId || 'overall'}-${getTodayLocalDate(tz)}.json`
    );
  };

  const scopeLine = eventId ? 'Check-in scans for this event' : 'Check-in scans across all events';
  const exportButton = (
    <button
      onClick={() => {
        void exportData();
      }}
      className="btn-secondary shrink-0 self-start text-sm font-medium text-blue-900 sm:self-auto dark:text-blue-300"
    >
      Export Data
    </button>
  );

  // `actions` is left off in the error state: with no figures there is nothing
  // to export, and the header still has to be there so the page keeps its strip
  // and its way back to the event.
  const renderHeader = (actions: React.ReactNode) =>
    embedded ? (
      <div className="page-header mb-6 gap-3 sm:items-start">
        <div className="page-header-title">
          {/* Embedded, the Events hub's section nav already names this page,
              so the title stays for heading navigation only and the hub
              keeps the page's one <h1>. */}
          <h2 className="sr-only">QR Code Analytics</h2>
          <p className="text-theme-text-secondary">{scopeLine}</p>
        </div>
        {actions}
      </div>
    ) : eventId ? (
      // Scoped to one event, this is one of that event's pages, so it keeps the
      // Events header and section strip the event's other pages carry.
      <EventsPageHeader
        adminHeader
        icon={QrCode}
        title="QR Code Analytics"
        subtitle={scopeLine}
        parentCrumbs={[{ label: eventTitle || 'Event', path: `/events/${eventId}` }]}
        actions={actions}
      />
    ) : (
      // Department-wide, it is a row of the Administration menu (/admin/analytics)
      // and draws the header every administration page shares.
      <AdminPageHeader title="QR Code Analytics" description={scopeLine} actions={actions} className="mb-6" />
    );
  const header = renderHeader(exportButton);

  // Loading draws the page it will become — header and the four metric cards,
  // placeholders where the figures go — and only until the first figures
  // arrive. The ten-second refresh sets `loading` too, and returning a bare
  // "Loading analytics..." for it replaced the whole page every ten seconds.
  if (loading && !metrics) {
    return (
      <div className={`mx-auto min-h-screen max-w-7xl ${shellPadding}`}>
        {header}
        <StatGrid columns={4} gap={4} className="mb-6">
          <span className="sr-only">Loading analytics...</span>
          {['Total Scans', 'Successful Check-Ins', 'Success Rate', 'Avg Time to Check-In'].map((label) => (
            <div key={label} className="bg-theme-surface rounded-lg p-4 shadow-md backdrop-blur-xs sm:p-6">
              <div className="text-theme-text-muted mb-1 text-sm font-medium">{label}</div>
              <div className="text-2xl font-bold sm:text-3xl">
                <SkeletonText className="w-16" />
              </div>
            </div>
          ))}
        </StatGrid>
      </div>
    );
  }

  if (error || !metrics) {
    return (
      <div className={`mx-auto max-w-7xl ${shellPadding}`}>
        {renderHeader(null)}
        <div className="flex items-center justify-center py-24">
          <div className="text-center">
            <p className="mb-4 text-red-700 dark:text-red-400" role="alert">
              {error || 'No analytics data available'}
            </p>
            <button
              onClick={() => {
                void loadMetrics();
              }}
              className="btn-primary rounded-md text-sm font-medium"
            >
              Retry
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className={`mx-auto min-h-screen max-w-7xl ${shellPadding}`}>
      {header}
      {refreshFailed && (
        <p className="alert-warning mb-4 text-sm" role="status">
          The figures could not be refreshed, so they may be out of date. The next refresh will try again.
        </p>
      )}

      {/* Key Metrics */}
      <StatGrid columns={4} gap={4} className="mb-6">
        <div className="bg-theme-surface rounded-lg p-4 shadow-md backdrop-blur-xs sm:p-6">
          <div className="text-theme-text-muted mb-1 text-sm font-medium">Total Scans</div>
          <div className="text-2xl font-bold text-blue-600 sm:text-3xl dark:text-blue-400">{metrics.totalScans}</div>
        </div>

        <div className="bg-theme-surface rounded-lg p-4 shadow-md backdrop-blur-xs sm:p-6">
          <div className="text-theme-text-muted mb-1 text-sm font-medium">Successful Check-Ins</div>
          <div className="text-2xl font-bold text-green-700 sm:text-3xl dark:text-green-600">
            {metrics.successfulCheckIns}
          </div>
        </div>

        <div className="bg-theme-surface rounded-lg p-4 shadow-md backdrop-blur-xs sm:p-6">
          <div className="text-theme-text-muted mb-1 text-sm font-medium">Success Rate</div>
          <div className="text-theme-text-primary text-2xl font-bold sm:text-3xl">{metrics.successRate}%</div>
        </div>

        <div className="bg-theme-surface rounded-lg p-4 shadow-md backdrop-blur-xs sm:p-6">
          <div className="text-theme-text-muted mb-1 text-sm font-medium">Avg Time to Check-In</div>
          <div className="text-theme-text-primary text-2xl font-bold sm:text-3xl">
            {formatWait(metrics.avgTimeToCheckIn)}
          </div>
        </div>
      </StatGrid>

      <div className="mb-6 grid grid-cols-1 gap-6 md:grid-cols-2">
        {/* Device Breakdown */}
        <div className="bg-theme-surface rounded-lg p-6 shadow-md backdrop-blur-xs">
          <h2 className="text-theme-text-primary mb-4 text-lg font-semibold">Device Breakdown</h2>
          <div className="space-y-3">
            {Object.entries(metrics.deviceBreakdown || {}).map(([device, count]) => {
              const total = Object.values(metrics.deviceBreakdown || {}).reduce((a, b) => a + b, 0);
              const percentage = total > 0 ? (count / total) * 100 : 0;

              return (
                <div key={device} className="space-y-1">
                  <div className="flex justify-between text-sm">
                    <span className="capitalize">{device}</span>
                    <span className="font-medium">
                      {count} ({Math.round(percentage)}%)
                    </span>
                  </div>
                  <div className="bg-theme-surface-secondary h-2 w-full rounded-full">
                    <div
                      className="h-2 rounded-full bg-blue-600 transition-all duration-300"
                      style={{ width: `${percentage}%` }}
                    ></div>
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {/* Error Breakdown */}
        <div className="bg-theme-surface rounded-lg p-6 shadow-md backdrop-blur-xs">
          <h2 className="text-theme-text-primary mb-4 text-lg font-semibold">Error Breakdown</h2>
          {Object.keys(metrics.errorBreakdown).length === 0 ? (
            <div className="text-theme-text-muted py-8 text-center">
              <svg
                className="mx-auto mb-2 h-12 w-12 text-green-700 dark:text-green-400"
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
              <p>No scan errors recorded</p>
            </div>
          ) : (
            <div className="space-y-2">
              {Object.entries(metrics.errorBreakdown)
                .sort(([, a], [, b]) => b - a)
                .map(([errorType, count]) => (
                  <div key={errorType} className="flex items-center justify-between">
                    <span className="text-theme-text-secondary flex-1 truncate text-sm">
                      {FAILURE_LABELS[errorType] ?? errorType}
                    </span>
                    <span className="ml-2 rounded-sm bg-red-100 px-2 py-1 text-xs font-semibold text-red-900 dark:bg-red-500/20 dark:text-red-300">
                      {count}
                    </span>
                  </div>
                ))}
            </div>
          )}
        </div>
      </div>

      {/* Hourly Activity */}
      <div className="bg-theme-surface mb-6 rounded-lg p-6 shadow-md backdrop-blur-xs">
        <h2 className="text-theme-text-primary mb-4 text-lg font-semibold">Activity by Hour</h2>
        {/* Twenty-four columns cannot fit 320px, the width SC 1.4.10 names: at
            that size each bar is under 10px and its hour label spills past the
            last one, off the edge of the screen. A chart is the case the scroll
            marker exists for — the bars keep a legible minimum width and the
            strip scrolls, rather than the last hours becoming unreadable.
            `min-w-full` keeps them stretched across a desktop. It needs its own
            tabIndex: the bars are divs, so there is nothing inside a keyboard
            could otherwise reach to scroll it. */}
        <div className="hscroll" data-mobile-scroll-region aria-label="Activity by hour" tabIndex={0}>
          <div className="flex h-48 min-w-full items-end justify-between gap-1">
            {(metrics.hourlyActivity || []).map(({ hour, count }) => {
              const maxCount = Math.max(...(metrics.hourlyActivity || []).map((h) => h.count), 1);
              const heightPercent = (count / maxCount) * 100;

              return (
                // The bar's percentage needs a parent with a height of its own:
                // in a column sized by its content every bar resolved to 0px.
                <div key={hour} className="flex h-full min-w-[18px] flex-1 flex-col items-center">
                  <div className="text-theme-text-secondary h-4 text-[10px] leading-4">{count > 0 ? count : ''}</div>
                  <div className="flex w-full flex-1 items-end">
                    <div
                      className="w-full rounded-t bg-blue-600 transition-all"
                      style={{ height: `${count > 0 ? Math.max(heightPercent, 2) : 0}%` }}
                      title={`${hour}:00: ${count}`}
                    ></div>
                  </div>
                  <div className="text-theme-text-muted mt-1 text-xs">{hour}</div>
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
};

export default AnalyticsDashboardPage;
