import type { AdminHoursEntry } from '../types';

interface EntrySystemMarksProps {
  entry: Pick<AdminHoursEntry, 'systemNote' | 'timesChangedByMember'>;
}

/**
 * What the system recorded about an entry, apart from the description its
 * member can edit: how a session was closed for them, and whether they then
 * changed its times.
 */
export const EntrySystemMarks: React.FC<EntrySystemMarksProps> = ({ entry }) => {
  if (!entry.systemNote && !entry.timesChangedByMember) return null;
  return (
    <div className="mt-1 flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-sm">
      {entry.timesChangedByMember && (
        <span className="rounded-full bg-yellow-500/20 px-2 py-0.5 text-xs font-medium text-yellow-800 dark:text-yellow-400">
          Times changed by member
        </span>
      )}
      {entry.systemNote && <span className="text-theme-text-secondary">{entry.systemNote}</span>}
    </div>
  );
};
