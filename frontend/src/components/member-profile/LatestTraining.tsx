import React from 'react';
import type { TrainingRecord } from '../../types/training';
import { formatCalendarDate } from '../../utils/dateFormatting';
import { formatHours } from '../../utils/hoursFormatting';
import { getTrainingStatusLabel } from '../../utils/trainingColors';

const SHOWN = 2;

interface LatestTrainingProps {
  /** In the order the server lists them, newest first. */
  records: TrainingRecord[];
  onOpenAll: () => void;
}

/** The newest records on the overview; the Training tab has the rest. */
export const LatestTraining: React.FC<LatestTrainingProps> = ({ records, onOpenAll }) => (
  <section className="card p-6" aria-labelledby="latest-training-heading">
    <div className="mb-3 flex items-center justify-between gap-3">
      <h2 id="latest-training-heading" className="text-theme-text-primary text-lg font-semibold">
        Latest training
      </h2>
      {records.length > SHOWN && (
        <button
          type="button"
          onClick={onOpenAll}
          className="touch:min-h-11 text-sm font-medium text-blue-700 hover:text-blue-800 dark:text-blue-400 dark:hover:text-blue-300"
        >
          All {records.length} records
        </button>
      )}
    </div>
    <ul className="divide-theme-surface-border divide-y">
      {records.slice(0, SHOWN).map((record) => (
        <li key={record.id} className="py-2">
          <p className="text-theme-text-primary text-sm font-medium break-words">{record.course_name}</p>
          <p className="text-theme-text-secondary text-sm">
            {[
              record.voided_at ? 'Voided' : getTrainingStatusLabel(record.status),
              record.completion_date && formatCalendarDate(record.completion_date),
              record.hours_completed > 0 && `${formatHours(record.hours_completed)} hrs`,
            ]
              .filter(Boolean)
              .join(' · ')}
          </p>
        </li>
      ))}
    </ul>
  </section>
);

export default LatestTraining;
