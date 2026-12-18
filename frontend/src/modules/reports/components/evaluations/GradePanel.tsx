/**
 * One calculated grade — a section's or the overall — and the evaluator's
 * choice to give a different one, with the reason.
 *
 * The score and the calculated grade are the server's; this only shows them
 * and records what the evaluator chose. The list opens on the calculated
 * grade, marked "(calculated)", which follows the ratings as they change.
 * Below it every level is listed by name, the calculated one included, and a
 * level picked by name is kept as the evaluator's own grade. Kept at the
 * calculated level it needs no reason, because the server reports a grade
 * equal to the calculated one as no change (evaluation_grading._result). If
 * later ratings move the calculated grade, the kept grade stands and the
 * reason is then required.
 */
import React from 'react';
import type { GradeResult, ScaleLevel } from '../../types/evaluations';
import { MAX_ANSWER_TEXT, describeCalculatedGrade } from '../../utils/evaluationRecord';

interface GradePanelProps {
  id: string;
  /** "Section grade" or "Overall grade". */
  title: string;
  result: GradeResult | undefined;
  levels: ScaleLevel[];
  /** The evaluator's grade, if they gave one, and its reason as typed. */
  overrideLevel: number | null;
  reason: string;
  readOnly: boolean;
  onChange?: ((level: number | null, reason: string) => void) | undefined;
}

export const GradePanel: React.FC<GradePanelProps> = ({
  id,
  title,
  result,
  levels,
  overrideLevel,
  reason,
  readOnly,
  onChange,
}) => {
  const calculated = result?.calculated_level ?? null;
  const changed = overrideLevel !== null && overrideLevel !== calculated;
  const kept = overrideLevel !== null && overrideLevel === calculated;
  const labelOf = (level: number | null) => levels.find((l) => l.value === level)?.label ?? '';

  return (
    <div className="bg-theme-surface-secondary mt-4 rounded-lg p-3">
      <p className="text-theme-text-primary text-sm">
        <span className="font-semibold">{title}:</span> {describeCalculatedGrade(result)}
      </p>
      {readOnly && result?.confirmed && (
        <p className="text-theme-text-secondary mt-1 text-sm">Confirmed by the evaluator.</p>
      )}
      {readOnly ? (
        result?.override_level != null && (
          <>
            <p className="text-theme-text-primary mt-1 text-sm">
              <span className="font-semibold">Evaluator&apos;s grade:</span> {result.override_label}
            </p>
            {result.reason && (
              <p className="text-theme-text-secondary mt-1 text-sm whitespace-pre-wrap">Why: {result.reason}</p>
            )}
          </>
        )
      ) : (
        <div className="mt-2 grid gap-2 sm:grid-cols-2">
          <div>
            <label htmlFor={`${id}-grade`} className="form-label">
              Your grade
            </label>
            <select
              id={`${id}-grade`}
              className="form-input"
              aria-describedby={kept ? `${id}-kept` : undefined}
              value={overrideLevel !== null ? String(overrideLevel) : ''}
              onChange={(e) => {
                const level = e.target.value ? Number(e.target.value) : null;
                // A reason explains a difference; one typed for another grade
                // must not come back if the calculated grade later moves.
                onChange?.(level, level === null || level === calculated ? '' : reason);
              }}
            >
              <option value="">
                {calculated !== null ? `${labelOf(calculated)} (calculated)` : 'Use the calculated grade'}
              </option>
              {levels.map((level) => (
                <option key={level.value} value={level.value}>
                  {level.label}
                </option>
              ))}
            </select>
          </div>
          {kept && (
            <p id={`${id}-kept`} className="text-theme-text-secondary text-sm sm:col-span-2">
              You chose {labelOf(overrideLevel)}. It stays {labelOf(overrideLevel)} if later ratings change the
              calculated grade, and you will then be asked why.
            </p>
          )}
          {changed && (
            <div className="sm:col-span-2">
              <label htmlFor={`${id}-reason`} className="form-label">
                Why is this {labelOf(overrideLevel)} rather than {labelOf(calculated) || 'ungraded'}? (required)
              </label>
              <textarea
                maxLength={MAX_ANSWER_TEXT}
                id={`${id}-reason`}
                className="form-input min-h-20"
                value={reason}
                onChange={(e) => onChange?.(overrideLevel, e.target.value)}
              />
            </div>
          )}
        </div>
      )}
    </div>
  );
};

export default GradePanel;
