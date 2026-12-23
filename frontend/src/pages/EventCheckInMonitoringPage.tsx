import React, { useCallback, useEffect, useState } from 'react';
import { useParams, Link } from 'react-router';
import { Activity, AlertTriangle } from 'lucide-react';
import { eventService } from '../services/api';
import type { CheckInMonitoringStats } from '../types/event';
import { getErrorMessage } from '../utils/errorHandling';
import { useTimezone } from '../hooks/useTimezone';
import { SkeletonText } from '../components/ux';
import { EventsPageHeader } from '../components/events/EventsPageHeader';
import { formatShortDateTime, formatTime } from '../utils/dateFormatting';
import { getRSVPStatusLabel } from '../utils/eventHelpers';
import { StatGrid } from '../components/ux/StatGrid';

/**
 * Event Check-In Monitoring Dashboard
 *
 * Provides real-time monitoring of check-in activity for event managers.
 * Auto-refreshes every 10 seconds to show live updates.
 *
 * Also surfaces members who tapped in before the event started. Their credited
 * time already begins at the scheduled start, so this is not a correction the
 * manager has to make — it is the one case where they might want to, for
 * somebody who really was setting up beforehand, and it is not visible from a
 * column of timestamps.
 */
/**
 * Renders a minutes count as the phrase a person would say out loud.
 *
 * "tapped in 95 minutes early" makes the reader do arithmetic to work out that
 * somebody turned up before the doors were open at all.
 */
function formatEarlyBy(minutes: number | null): string {
  if (minutes === null || minutes <= 0) return 'moments';
  if (minutes < 60) return `${minutes} minute${minutes === 1 ? '' : 's'}`;
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  const hourPart = `${hours} hour${hours === 1 ? '' : 's'}`;
  return rest === 0 ? hourPart : `${hourPart} ${rest} minute${rest === 1 ? '' : 's'}`;
}

const EventCheckInMonitoringPage: React.FC = () => {
  const { id: eventId } = useParams<{ id: string }>();
  const tz = useTimezone();

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [stats, setStats] = useState<CheckInMonitoringStats | null>(null);
  const [lastUpdated, setLastUpdated] = useState<Date>(new Date());

  const fetchStats = useCallback(async () => {
    if (!eventId) return;

    try {
      const data = await eventService.getCheckInMonitoring(eventId);
      // `api.get<T>` asserts the response shape rather than verifying it, and
      // the two activity lists are read unguarded below (`.length`, `.map`), so
      // a payload that is valid JSON but not this type took the page down
      // through the ErrorBoundary.
      //
      // Rejected rather than patched up. Filling in empty lists still leaves
      // every scalar undefined, and the page then renders blank totals, a bare
      // "%", an inactive check-in badge and "N/A" event times as though that
      // were the live picture — worse than an error for the officer working the
      // door from it. The `catch` below already has an error state; this hands
      // the failure to it.
      //
      // Every required field, not a sample of them. A first version checked the
      // two arrays and three of the counters, which still accepted a response
      // missing `event_name`, `is_check_in_active` and both window timestamps —
      // exactly the blank-and-plausible render the check exists to prevent.
      // `created_by_name`, `avg_check_in_time_minutes` and `last_check_in_at`
      // are absent: the type makes them optional or nullable, and the page
      // renders each one's empty case deliberately.
      const REQUIRED: Array<[keyof CheckInMonitoringStats, 'string' | 'number' | 'boolean' | 'array']> = [
        ['event_id', 'string'],
        ['event_name', 'string'],
        ['event_type', 'string'],
        ['start_datetime', 'string'],
        ['end_datetime', 'string'],
        ['check_in_window_start', 'string'],
        ['check_in_window_end', 'string'],
        ['is_check_in_active', 'boolean'],
        ['total_eligible_members', 'number'],
        ['total_rsvps', 'number'],
        ['total_checked_in', 'number'],
        ['check_in_rate', 'number'],
        ['early_check_in_count', 'number'],
        ['early_check_in_threshold_minutes', 'number'],
        ['recent_check_ins', 'array'],
        ['early_check_ins', 'array'],
      ];
      const missing = data
        ? REQUIRED.filter(([field, kind]) =>
            kind === 'array' ? !Array.isArray(data[field]) : typeof data[field] !== kind
          ).map(([field]) => field)
        : REQUIRED.map(([field]) => field);
      if (missing.length > 0) {
        throw new Error(
          `The check-in monitoring service returned an unexpected response (missing: ${missing.join(', ')}).`
        );
      }
      setStats(data);
      setLastUpdated(new Date());
      // Cleared only by a good poll, never as the next one starts: clearing it
      // first took the "Not updating" warning down for every request on a
      // weak connection, so it blinked every ten seconds instead of staying up.
      setError(null);
    } catch (err: unknown) {
      setError(getErrorMessage(err, 'Failed to load monitoring data'));
    } finally {
      setLoading(false);
    }
  }, [eventId]);

  useEffect(() => {
    if (!eventId) return;

    void fetchStats();

    // Auto-refresh every 10 seconds
    const interval = setInterval(() => {
      void fetchStats();
    }, 10000);

    return () => clearInterval(interval);
  }, [eventId, fetchStats]);

  const formatTimeAgo = (dateStr: string) => {
    const date = new Date(dateStr);
    const now = new Date();
    const diffMs = now.getTime() - date.getTime();
    const diffMins = Math.floor(diffMs / 60000);

    if (diffMins < 1) return 'Just now';
    if (diffMins === 1) return '1 minute ago';
    if (diffMins < 60) return `${diffMins} minutes ago`;

    const diffHours = Math.floor(diffMins / 60);
    if (diffHours === 1) return '1 hour ago';
    if (diffHours < 24) return `${diffHours} hours ago`;

    const diffDays = Math.floor(diffHours / 24);
    if (diffDays === 1) return '1 day ago';
    return `${diffDays} days ago`;
  };

  // The middle crumb is a plain "Event" link back to the record in every
  // branch. This page never loads the event itself, only `stats`, and naming
  // the crumb when they arrived wrapped the trail to a second line on a phone
  // and pushed the page down; the name is under the title anyway. Every branch
  // draws the header, so the strip and that way back never vanish.
  const eventCrumb = { label: 'Event', path: `/events/${eventId ?? ''}` };
  const placeholderHeader = (
    <EventsPageHeader adminHeader icon={Activity} title="Check-In Monitoring" parentCrumbs={[eventCrumb]} />
  );

  // Loading draws the page it will become — the header and the four metric
  // cards, with placeholders where the figures go. A line of text in a narrower
  // column was replaced by them wholesale, and the cards landed ~290px lower.
  if (loading) {
    return (
      <div className="mx-auto min-h-screen max-w-7xl px-4 py-8 sm:px-6 lg:px-8">
        <EventsPageHeader
          adminHeader
          icon={Activity}
          title="Check-In Monitoring"
          parentCrumbs={[eventCrumb]}
          subtitle={
            <>
              <p className="text-theme-text-secondary text-xl">
                <SkeletonText className="w-48" />
              </p>
              {/* The "Organized by" line. */}
              <p className="mt-1 text-sm">
                <SkeletonText className="w-36" />
              </p>
            </>
          }
          actions={
            <div className="sm:text-right">
              <div className="text-sm">
                <SkeletonText className="w-36" />
              </div>
              <div className="mt-1 flex sm:justify-end">
                <div className="px-3 py-1 text-sm">
                  <SkeletonText className="w-24" />
                </div>
              </div>
            </div>
          }
        />
        <StatGrid columns={4} gap={4} className="mb-6">
          <span className="sr-only">Loading monitoring dashboard...</span>
          {['Checked In', 'Check-In Rate', 'Total RSVPs', 'Avg Check-In Time'].map((label) => (
            <div key={label} className="bg-theme-surface rounded-lg p-6 shadow-md backdrop-blur-xs">
              <div className="text-theme-text-muted mb-1 text-sm font-medium">{label}</div>
              <div className="text-3xl font-bold">
                <SkeletonText className="w-16" />
              </div>
              <div className="mt-1 text-sm">
                <SkeletonText className="w-24" />
              </div>
            </div>
          ))}
        </StatGrid>
      </div>
    );
  }

  // Only when there is nothing to show: one failed 10-second poll used to
  // replace the live dashboard the door officer was working from, and the
  // next good poll brought it back, so a weak connection made it flash. Past
  // loading, no figures means the first load failed, so `error` is set here.
  if (!stats) {
    return (
      <div className="mx-auto max-w-7xl px-4 py-8 sm:px-6 lg:px-8">
        {placeholderHeader}
        <div className="mb-4 rounded-lg border border-red-500/30 bg-red-500/10 p-4">
          <p className="text-red-700 dark:text-red-300">{error ?? 'Failed to load monitoring data'}</p>
        </div>
        <Link
          to={`/events/${eventId}`}
          className="mobile-touch-target text-blue-600 hover:text-blue-800 dark:text-blue-400 dark:hover:text-blue-300"
        >
          ← Back to Event
        </Link>
      </div>
    );
  }

  // The API measures each check-in as minutes *before* the event started, so a
  // crowd that arrived after the doors opened averages negative. Rendering the
  // raw value under a fixed "before event start" caption read as "-147m before
  // event start"; show the magnitude and let the caption carry the direction.
  const avgCheckInMinutes = stats.avg_check_in_time_minutes;

  return (
    <div className="mx-auto min-h-screen max-w-7xl px-4 py-8 sm:px-6 lg:px-8">
      <EventsPageHeader
        adminHeader
        icon={Activity}
        title="Check-In Monitoring"
        parentCrumbs={[eventCrumb]}
        subtitle={
          <>
            <p className="text-theme-text-secondary text-xl">{stats.event_name}</p>
            {/* This route has no event payload to read the organizer from, and
                it is the screen a manager actually works the check-in list
                from. The endpoint is already events.manage-gated, so presence
                of the name is the only condition worth checking. */}
            {stats.created_by_name && (
              <p className="text-theme-text-muted mt-1 text-sm">Organized by {stats.created_by_name}</p>
            )}
          </>
        }
        actions={
          <div className="sm:text-right">
            {error && (
              <p className="text-sm text-red-700 dark:text-red-300" role="status">
                Not updating: {error}
              </p>
            )}
            <div className="text-theme-text-muted text-sm">Last updated: {formatTime(lastUpdated, tz)}</div>
            <div className="mt-1 flex sm:justify-end">
              {stats.is_check_in_active ? (
                <span className="inline-flex items-center rounded-full bg-green-100 px-3 py-1 text-sm font-medium text-green-900 dark:bg-green-500/20 dark:text-green-300">
                  <span className="mr-2 h-2 w-2 animate-pulse rounded-full bg-green-600"></span>
                  Check-In Active
                </span>
              ) : (
                <span className="bg-theme-surface text-theme-text-secondary inline-flex items-center rounded-full px-3 py-1 text-sm font-medium">
                  Check-In Inactive
                </span>
              )}
            </div>
          </div>
        }
      />

      {/* Key Metrics */}
      <StatGrid columns={4} gap={4} className="mb-6">
        {/* Total Checked In */}
        <div className="bg-theme-surface rounded-lg p-6 shadow-md backdrop-blur-xs">
          <div className="text-theme-text-muted mb-1 text-sm font-medium">Checked In</div>
          <div className="text-theme-text-primary text-3xl font-bold">{stats.total_checked_in}</div>
          <div className="text-theme-text-secondary mt-1 text-sm">of {stats.total_eligible_members} members</div>
        </div>

        {/* Check-In Rate */}
        <div className="bg-theme-surface rounded-lg p-6 shadow-md backdrop-blur-xs">
          <div className="text-theme-text-muted mb-1 text-sm font-medium">Check-In Rate</div>
          <div className="text-theme-text-primary text-3xl font-bold">{stats.check_in_rate}%</div>
          <div className="mt-2">
            <div className="bg-theme-surface-secondary h-2 w-full rounded-full">
              <div
                className="h-2 rounded-full bg-blue-600 transition-all duration-300"
                style={{ width: `${Math.min(stats.check_in_rate, 100)}%` }}
              ></div>
            </div>
          </div>
        </div>

        {/* Total RSVPs */}
        <div className="bg-theme-surface rounded-lg p-6 shadow-md backdrop-blur-xs">
          <div className="text-theme-text-muted mb-1 text-sm font-medium">Total RSVPs</div>
          <div className="text-theme-text-primary text-3xl font-bold">{stats.total_rsvps}</div>
          <div className="text-theme-text-secondary mt-1 text-sm">{stats.total_checked_in} checked in</div>
        </div>

        {/* Average Check-In Time */}
        <div className="bg-theme-surface rounded-lg p-6 shadow-md backdrop-blur-xs">
          <div className="text-theme-text-muted mb-1 text-sm font-medium">Avg Check-In Time</div>
          <div className="text-theme-text-primary text-3xl font-bold">
            {avgCheckInMinutes !== null && avgCheckInMinutes !== undefined
              ? `${Math.abs(Math.round(avgCheckInMinutes))}m`
              : 'N/A'}
          </div>
          <div className="text-theme-text-secondary mt-1 text-sm">
            {avgCheckInMinutes !== null && avgCheckInMinutes !== undefined && avgCheckInMinutes < 0
              ? 'after event start'
              : 'before event start'}
          </div>
        </div>
      </StatGrid>

      {/* Early check-ins — members who tapped in before the event started. */}
      {stats.early_check_in_count > 0 && (
        <div
          className="mb-6 rounded-lg border border-yellow-500/40 bg-yellow-50 p-6 dark:bg-yellow-500/10"
          role="status"
        >
          <div className="flex items-start gap-3">
            <AlertTriangle
              className="mt-0.5 h-5 w-5 shrink-0 text-yellow-700 dark:text-yellow-400"
              aria-hidden="true"
            />
            <div className="min-w-0 flex-1">
              <h2 className="text-theme-text-primary text-lg font-semibold">
                {stats.early_check_in_count === 1
                  ? '1 member checked in before the event started'
                  : `${stats.early_check_in_count} members checked in before the event started`}
              </h2>
              <p className="text-theme-text-secondary mt-1 text-sm">
                Their hours are credited from {formatTime(stats.start_datetime, tz)}, not from when they tapped in, so
                nothing needs correcting for a member who simply arrived early. If somebody was genuinely working before
                the event — setting up, or on another task — override their check-in time on the event's attendance list
                to credit it.
              </p>
              <ul className="mt-3 space-y-1">
                {stats.early_check_ins.map((activity) => (
                  <li key={activity.user_id} className="text-theme-text-primary text-sm">
                    <span className="font-medium">{activity.user_name}</span>
                    {' — tapped in '}
                    {formatEarlyBy(activity.early_check_in_minutes)}
                    {' early, at '}
                    {formatTime(activity.checked_in_at, tz)}
                  </li>
                ))}
              </ul>
              <Link
                to={`/events/${eventId}`}
                className="mt-3 inline-block text-sm text-blue-600 hover:text-blue-800 dark:text-blue-400 dark:hover:text-blue-300"
              >
                Open the attendance list →
              </Link>
            </div>
          </div>
        </div>
      )}

      {/* Event Info */}
      <div className="bg-theme-surface mb-6 rounded-lg p-6 shadow-md backdrop-blur-xs">
        <h2 className="text-theme-text-primary mb-4 text-lg font-semibold">Event Details</h2>
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          <div>
            <span className="text-theme-text-secondary font-medium">Event Time:</span>
            <br />
            <span className="text-theme-text-primary">
              {formatShortDateTime(stats.start_datetime, tz)} - {formatShortDateTime(stats.end_datetime, tz)}
            </span>
          </div>
          <div>
            <span className="text-theme-text-secondary font-medium">Check-In Window:</span>
            <br />
            <span className="text-theme-text-primary">
              {formatShortDateTime(stats.check_in_window_start, tz)} -{' '}
              {formatShortDateTime(stats.check_in_window_end, tz)}
            </span>
          </div>
        </div>
      </div>

      {/* Recent Check-Ins */}
      <div className="bg-theme-surface rounded-lg p-6 shadow-md backdrop-blur-xs">
        <div className="mb-4 flex items-center justify-between">
          <h2 className="text-theme-text-primary text-lg font-semibold">Recent Check-Ins</h2>
          {stats.last_check_in_at && (
            <span className="text-theme-text-muted text-sm">Last: {formatTimeAgo(stats.last_check_in_at)}</span>
          )}
        </div>

        {stats.recent_check_ins.length === 0 ? (
          <div className="text-theme-text-muted py-8 text-center">No one has checked in yet.</div>
        ) : (
          <div>
            <table className="rwd-table divide-theme-surface-border min-w-full divide-y">
              <thead>
                <tr>
                  <th
                    scope="col"
                    className="text-theme-text-muted px-6 py-3 text-left text-xs font-medium tracking-wider uppercase"
                  >
                    Member
                  </th>
                  <th
                    scope="col"
                    className="text-theme-text-muted px-6 py-3 text-left text-xs font-medium tracking-wider uppercase"
                  >
                    Email
                  </th>
                  <th
                    scope="col"
                    className="text-theme-text-muted px-6 py-3 text-left text-xs font-medium tracking-wider uppercase"
                  >
                    Status
                  </th>
                  <th
                    scope="col"
                    className="text-theme-text-muted px-6 py-3 text-left text-xs font-medium tracking-wider uppercase"
                  >
                    Guests
                  </th>
                  <th
                    scope="col"
                    className="text-theme-text-muted px-6 py-3 text-left text-xs font-medium tracking-wider uppercase"
                  >
                    Checked In
                  </th>
                </tr>
              </thead>
              <tbody className="divide-theme-surface-border divide-y">
                {stats.recent_check_ins.map((activity) => (
                  <tr key={activity.user_id} className="hover:bg-theme-surface-hover">
                    <td data-label="Member" className="px-6 py-4 whitespace-nowrap">
                      <div className="text-theme-text-primary text-sm font-medium">
                        {activity.user_name}
                        {activity.early_check_in_minutes !== null &&
                          activity.early_check_in_minutes >= stats.early_check_in_threshold_minutes &&
                          !activity.check_in_overridden && (
                            <span
                              className="ml-2 inline-flex rounded-full bg-yellow-100 px-2 py-0.5 text-xs font-semibold text-yellow-800 dark:bg-yellow-500/20 dark:text-yellow-400"
                              title={`Tapped in ${formatEarlyBy(activity.early_check_in_minutes)} before the event started`}
                            >
                              Early
                            </span>
                          )}
                      </div>
                    </td>
                    <td data-label="Email" className="px-6 py-4 whitespace-nowrap">
                      <div className="text-theme-text-secondary text-sm">{activity.user_email}</div>
                    </td>
                    <td data-label="Status" className="px-6 py-4 whitespace-nowrap">
                      <span className="inline-flex rounded-full bg-green-100 px-2 py-1 text-xs leading-5 font-semibold text-green-800 dark:bg-green-500/20 dark:text-green-400">
                        {getRSVPStatusLabel(activity.rsvp_status)}
                      </span>
                    </td>
                    <td data-label="Guests" className="text-theme-text-secondary px-6 py-4 text-sm whitespace-nowrap">
                      {activity.guest_count}
                    </td>
                    <td
                      data-label="Checked in"
                      className="text-theme-text-secondary px-6 py-4 text-sm whitespace-nowrap"
                    >
                      {formatTimeAgo(activity.checked_in_at)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Auto-Refresh Indicator */}
      <div className="text-theme-text-muted mt-6 text-center text-sm">Auto-refreshing every 10 seconds</div>
    </div>
  );
};

export default EventCheckInMonitoringPage;
