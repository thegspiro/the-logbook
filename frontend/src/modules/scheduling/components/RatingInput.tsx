import React from 'react';
import { StarRating } from './StarRating';

interface RatingInputProps {
  value: number | null | undefined;
  /** Called with undefined when the chosen level is picked again, which clears it. */
  onChange: (value: number | undefined) => void;
  scaleType: string;
  /** The department's level names, keyed "1", "2", … */
  levels: Record<string, string>;
  label: string;
}

/**
 * A shift report rating, asked for on the department's own scale.
 *
 * Shared by the new-report form and the draft editor so one department is not
 * asked for named levels on the first and stars on the second.
 */
export const RatingInput: React.FC<RatingInputProps> = ({ value, onChange, scaleType, levels, label }) => {
  const pick = (level: number) => onChange(value === level ? undefined : level);

  if (scaleType === 'stars') {
    return (
      <div className="flex items-center gap-1">
        <StarRating value={value ?? 0} onChange={pick} label={label} />
        {value ? (
          <span className="text-theme-text-muted ml-1 text-xs">{levels[String(value)] || `Level ${value}`}</span>
        ) : null}
      </div>
    );
  }

  const count = Object.keys(levels).length || 5;
  return (
    <div className="flex flex-wrap items-center gap-1" role="group" aria-label={label}>
      {Array.from({ length: count }, (_, i) => i + 1).map((level) => (
        <button
          key={level}
          type="button"
          aria-pressed={value === level}
          onClick={() => pick(level)}
          className={`touch:min-h-11 rounded-lg border px-2.5 py-1 text-xs font-medium transition-colors ${
            value === level
              ? 'border-violet-500/30 bg-violet-500/10 text-violet-700 dark:text-violet-400'
              : 'bg-theme-surface-hover text-theme-text-muted border-theme-surface-border hover:border-violet-500/30'
          }`}
        >
          {levels[String(level)] || `Level ${level}`}
        </button>
      ))}
    </div>
  );
};
