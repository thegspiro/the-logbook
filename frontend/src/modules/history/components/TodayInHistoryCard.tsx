/**
 * "Today in history": what happened on today's day and month in earlier
 * years, dated to the day. The server picks the entries, by the department's
 * calendar, and only what the caller may read.
 */
import React, { useEffect, useState } from 'react';
import { Link } from 'react-router';
import { CalendarDays } from 'lucide-react';
import { historyTimelineService } from '../services/api';
import type { TimelineEntry } from '../types';
import { timelineEntryPath } from '../utils/timeline';

interface TodayInHistoryCardProps {
  /** The Dashboard hides the card on a day with nothing to show; the
   * History home says so instead. */
  hideWhenEmpty?: boolean;
}

export const TodayInHistoryCard: React.FC<TodayInHistoryCardProps> = ({ hideWhenEmpty = false }) => {
  const [entries, setEntries] = useState<TimelineEntry[] | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let cancelled = false;
    historyTimelineService
      .today()
      .then((list) => {
        if (!cancelled) setEntries(list);
      })
      .catch(() => {
        // The Dashboard leaves out a card that cannot load; the History home
        // must not say that nothing happened when it could not find out.
        if (!cancelled) setFailed(true);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  if (entries === null && !failed) return null;
  if (hideWhenEmpty && !entries?.length) return null;

  return (
    <section aria-labelledby="today-in-history-heading" className="card p-4">
      <h2
        id="today-in-history-heading"
        className="text-theme-text-primary mb-3 flex items-center gap-2 text-lg font-semibold"
      >
        <CalendarDays className="h-5 w-5" aria-hidden="true" />
        Today in history
      </h2>
      {!entries ? (
        <p className="text-theme-text-secondary text-sm">Today&apos;s history could not be loaded.</p>
      ) : entries.length === 0 ? (
        <p className="text-theme-text-secondary text-sm">Nothing in the archive happened on this day.</p>
      ) : (
        <ul className="divide-theme-surface-border divide-y">
          {entries.map((entry) => (
            <li key={entry.key} className="py-2">
              <span className="text-theme-text-secondary mr-2 text-sm font-medium">{entry.date.slice(0, 4)}</span>
              <Link
                to={timelineEntryPath(entry)}
                className="touch-target-phone link-underline text-theme-text-primary inline-flex items-center"
              >
                {entry.label}
              </Link>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
};

export default TodayInHistoryCard;
