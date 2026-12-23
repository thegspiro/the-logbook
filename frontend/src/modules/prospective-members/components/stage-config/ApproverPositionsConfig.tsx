/**
 * Who has to sign off on a multi-signer approval stage, in signing order.
 *
 * Each signer is one of the department's positions. The server matches a
 * signer by position slug, so a name typed by hand that matched none ("Chief"
 * where the department has "fire_chief") was a signature nobody could give,
 * and the stage never completed.
 */

import React from 'react';
import { Plus, Trash2 } from 'lucide-react';
import { usePositionOptions } from './usePositionOptions';

interface ApproverPositionsConfigProps {
  value: string[];
  onChange: (positions: string[]) => void;
}

const fold = (key: string): string => key.trim().toLowerCase();

const ApproverPositionsConfig: React.FC<ApproverPositionsConfigProps> = ({ value, onChange }) => {
  const { options, isLoading, failed } = usePositionOptions(value);

  if (isLoading) return <p className="text-theme-text-muted text-sm">Loading positions…</p>;

  return (
    <>
      {failed && (
        <p className="text-theme-text-muted mb-2 text-xs" role="status">
          Positions could not be loaded. Only the positions already required can be chosen.
        </p>
      )}
      {value.map((role, idx) => (
        <div key={idx} className="mb-2 flex items-center gap-2">
          <select
            value={options.find((option) => fold(option.key) === fold(role))?.key ?? ''}
            onChange={(e) => onChange(value.map((current, i) => (i === idx ? e.target.value : current)))}
            aria-label={`Approver position ${idx + 1}`}
            className="form-input flex-1"
          >
            <option value="">Choose a position</option>
            {options.map((option) => (
              <option key={option.key} value={option.key}>
                {option.label}
              </option>
            ))}
          </select>
          {value.length > 1 && (
            <button
              type="button"
              onClick={() => onChange(value.filter((_, i) => i !== idx))}
              className="btn-icon"
              aria-label={`Remove approver position ${idx + 1}`}
            >
              <Trash2 className="h-4 w-4" aria-hidden="true" />
            </button>
          )}
        </div>
      ))}
      <button
        type="button"
        onClick={() => onChange([...value, ''])}
        className="flex items-center gap-1 text-sm text-red-700 transition-colors dark:text-red-400 dark:hover:text-red-300"
      >
        <Plus className="h-3 w-3" aria-hidden="true" /> Add approver position
      </button>
    </>
  );
};

export default ApproverPositionsConfig;
