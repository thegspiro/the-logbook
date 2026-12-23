/**
 * The positions an Interview Requirement stage needs an interview from.
 *
 * The stage completes only when each ticked position has an interview logged
 * by someone holding it on the day they interviewed. The server grades by the
 * position's slug, so that is what is stored; the department's own name is what
 * is shown. Every position the department has is offered, the Chief's rank
 * mirror and committees such as the Board of Directors included, except the
 * baseline Member position, which everyone holds.
 *
 * A stored value the department no longer has (a deleted position, or an
 * office key typed before this picker existed) stays listed and ticked, so a
 * requirement is never dropped without someone unticking it.
 */

import React from 'react';
import { usePositionOptions } from './usePositionOptions';

interface InterviewerPositionsConfigProps {
  value: string[];
  onChange: (positions: string[]) => void;
}

const InterviewerPositionsConfig: React.FC<InterviewerPositionsConfigProps> = ({ value, onChange }) => {
  const { options, isLoading, failed } = usePositionOptions(value);

  const selected = new Set(value.map((key) => key.trim().toLowerCase()));

  // Compared trimmed and case-blind, as the server matches, so a padded
  // stored value (" chief ") can still be unticked.
  const toggle = (key: string, checked: boolean) => {
    const folded = key.trim().toLowerCase();
    onChange(checked ? [...value, key.trim()] : value.filter((v) => v.trim().toLowerCase() !== folded));
  };

  return (
    <fieldset>
      <legend className="text-theme-text-muted mb-2 block text-sm">Required Interviewer Positions (optional)</legend>
      <p className="text-theme-text-muted mb-2 text-xs">
        The stage waits until each ticked position has an interview from someone holding it when they interviewed.
      </p>
      {isLoading ? (
        <p className="text-theme-text-muted text-sm">Loading positions…</p>
      ) : (
        <>
          {failed && (
            <p className="text-theme-text-muted mb-2 text-xs" role="status">
              Positions could not be loaded. The positions already required are listed below.
            </p>
          )}
          {options.length === 0 ? (
            <p className="text-theme-text-muted text-sm">This department has no positions to choose from.</p>
          ) : (
            <ul className="grid gap-1 sm:grid-cols-2">
              {options.map((option) => (
                <li key={option.key}>
                  <label className="text-theme-text-secondary flex min-h-11 items-center gap-2 text-sm">
                    <input
                      type="checkbox"
                      className="form-checkbox"
                      checked={selected.has(option.key.trim().toLowerCase())}
                      onChange={(e) => toggle(option.key, e.target.checked)}
                    />
                    {option.label}
                  </label>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </fieldset>
  );
};

export default InterviewerPositionsConfig;
