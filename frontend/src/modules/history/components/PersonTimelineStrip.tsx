/**
 * A person's own timeline: the events they took part in, their line-of-duty
 * death, and the positions they held with a date entered. The server filters
 * it to what the viewer may read.
 */
import React, { useEffect, useState } from 'react';
import { historyTimelineService } from '../services/api';
import type { TimelineEntry } from '../types';
import { TimelineList } from './TimelineList';

interface PersonTimelineStripProps {
  personId: string;
  /** Raised when something it is drawn from was saved. */
  refreshKey: number;
}

export const PersonTimelineStrip: React.FC<PersonTimelineStripProps> = ({ personId, refreshKey }) => {
  const [entries, setEntries] = useState<TimelineEntry[]>([]);

  useEffect(() => {
    let cancelled = false;
    historyTimelineService
      .personTimeline(personId)
      .then((list) => {
        if (!cancelled) setEntries(list);
      })
      .catch(() => {
        if (!cancelled) setEntries([]);
      });
    return () => {
      cancelled = true;
    };
  }, [personId, refreshKey]);

  if (entries.length === 0) return null;
  return (
    <section aria-labelledby="person-timeline-heading">
      <h2 id="person-timeline-heading" className="text-theme-text-primary mb-2 text-lg font-semibold">
        Timeline
      </h2>
      <TimelineList entries={entries} emptyText="" />
    </section>
  );
};
