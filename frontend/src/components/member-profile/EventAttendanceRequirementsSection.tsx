/**
 * A member's event count requirements ("3 community outreach events a year")
 * and the events whose check-ins counted toward each.
 *
 * The page fetches the progress (``useEventCountProgress``) and mounts this
 * only when there is something to show: a requirement, or a failed read,
 * which gets an error and a retry rather than an empty card.
 */

import React from 'react';
import { Link } from 'react-router';
import { formatCalendarDate, formatDate } from '../../utils/dateFormatting';
import { useTimezone } from '../../hooks/useTimezone';
import { getEventTypeLabel } from '../../utils/eventHelpers';
import type { EventCountProgress, EventCountStatus } from '../../types/training';

interface Props {
  progress: EventCountProgress[];
  failed: boolean;
  onRetry: () => void;
  /** "you" on one's own profile, so the prorated note reads naturally. */
  isSelf: boolean;
}

const STATUS: Record<EventCountStatus, { label: string; text: string; bar: string }> = {
  met: { label: 'Met', text: 'text-green-700 dark:text-green-400', bar: 'bg-green-600' },
  in_progress: { label: 'In progress', text: 'text-amber-800 dark:text-amber-300', bar: 'bg-amber-600' },
  not_met: { label: 'Not met', text: 'text-red-700 dark:text-red-400', bar: 'bg-red-700' },
  not_applicable: { label: 'Not required', text: 'text-theme-text-secondary', bar: 'bg-theme-surface-border' },
};

const periodLabel = (p: EventCountProgress): string =>
  `${formatCalendarDate(p.period_start)} to ${formatCalendarDate(p.period_end)}`;

const EventAttendanceRequirementsSection: React.FC<Props> = ({ progress, failed, onRetry, isSelf }) => {
  const tz = useTimezone();

  if (failed) {
    return (
      <section className="card p-6" aria-labelledby="event-attendance-requirements">
        <h2 id="event-attendance-requirements" className="text-theme-text-primary mb-2 text-lg font-semibold">
          Event Attendance Requirements
        </h2>
        <p role="alert" className="text-theme-text-secondary text-sm">
          The event attendance requirements could not be loaded.
        </p>
        <button type="button" className="btn-secondary mt-3" onClick={onRetry}>
          Try again
        </button>
      </section>
    );
  }
  if (progress.length === 0) return null;

  return (
    <section className="card p-6" aria-labelledby="event-attendance-requirements">
      <h2 id="event-attendance-requirements" className="text-theme-text-primary mb-4 text-lg font-semibold">
        Event Attendance Requirements
      </h2>
      <ul className="space-y-5">
        {progress.map((p) => {
          const style = STATUS[p.status];
          const shown = Math.min(p.attended_count, p.target);
          const pct = p.target > 0 ? Math.min(100, (p.attended_count / p.target) * 100) : 0;
          return (
            <li key={p.requirement_id} className="space-y-1">
              <div className="flex flex-wrap items-baseline justify-between gap-2 text-sm">
                <span className="text-theme-text-primary font-medium">{p.name}</span>
                <span className="text-theme-text-primary font-medium">
                  {p.target > 0
                    ? `${p.attended_count} of ${p.target} event${p.target === 1 ? '' : 's'}`
                    : `${p.attended_count} event${p.attended_count === 1 ? '' : 's'}`}
                </span>
              </div>
              <div
                className="bg-theme-surface-secondary h-2 w-full overflow-hidden rounded-full"
                role="progressbar"
                aria-label={`${p.name} progress`}
                aria-valuemin={0}
                aria-valuemax={p.target}
                aria-valuenow={shown}
              >
                <div className={`h-full rounded-full ${style.bar}`} style={{ width: `${pct}%` }} />
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="text-theme-text-secondary">{periodLabel(p)}</span>
                <span className={`font-medium ${style.text}`}>{style.label}</span>
              </div>
              {p.prorated && p.target > 0 && (
                <p className="text-theme-text-secondary text-xs">
                  Reduced from {p.required_count} because {isSelf ? 'you' : 'this member'} joined during the period.
                </p>
              )}
              {p.events.length > 0 ? (
                <details className="mt-1">
                  <summary className="text-theme-text-secondary mobile-touch-target cursor-pointer text-sm">
                    Events that counted ({p.events.length})
                  </summary>
                  <ul className="mt-1 space-y-1">
                    {p.events.map((e) => (
                      <li key={e.event_id} className="flex flex-wrap items-baseline justify-between gap-2 text-sm">
                        <Link to={`/events/${e.event_id}`} className="text-blue-700 hover:underline dark:text-blue-300">
                          {e.title}
                        </Link>
                        <span className="text-theme-text-secondary text-xs">
                          {formatDate(e.start_datetime, tz)} · {e.custom_category ?? getEventTypeLabel(e.event_type)}
                        </span>
                      </li>
                    ))}
                  </ul>
                </details>
              ) : (
                <p className="text-theme-text-secondary text-sm">No events have counted yet this period.</p>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
};

export default EventAttendanceRequirementsSection;
