/**
 * A station's names and numbers over time — Hose House No. 2 until 1931,
 * Station 2 after — each with its own dates.
 */
import React from 'react';
import { Plus, Trash2 } from 'lucide-react';
import type { StationNameWrite } from '../types';
import { blankStationName } from '../utils/stationCatalogue';
import { PartialDateInput } from './PartialDateInput';

interface StationNamesEditorProps {
  value: StationNameWrite[];
  onChange: (next: StationNameWrite[]) => void;
  disabled?: boolean;
}

export const StationNamesEditor: React.FC<StationNamesEditorProps> = ({ value, onChange, disabled = false }) => {
  const update = (index: number, change: Partial<StationNameWrite>) =>
    onChange(value.map((n, i) => (i === index ? { ...n, ...change } : n)));

  return (
    <div className="space-y-3">
      {value.length === 0 && <p className="text-theme-text-secondary text-sm">No earlier names recorded.</p>}
      {value.map((entry, index) => (
        <fieldset key={index} className="card-secondary space-y-3 rounded-md p-3" disabled={disabled}>
          <legend className="legend-inside text-theme-text-primary font-medium">Name {index + 1}</legend>
          <div className="grid gap-3 md:grid-cols-2">
            <label className="block">
              <span className="form-label">Name</span>
              <input
                value={entry.name}
                maxLength={150}
                placeholder="Hose House No. 2"
                onChange={(e) => update(index, { name: e.target.value })}
                className="form-input"
              />
            </label>
            <label className="block">
              <span className="form-label">Number</span>
              <input
                value={entry.number ?? ''}
                maxLength={20}
                onChange={(e) => update(index, { number: e.target.value })}
                className="form-input"
              />
            </label>
            <PartialDateInput
              label="From"
              value={entry.start_date}
              precision={entry.start_precision}
              circa={entry.start_circa}
              onChange={(next) =>
                update(index, { start_date: next.value, start_precision: next.precision, start_circa: next.circa })
              }
            />
            <PartialDateInput
              label="To"
              value={entry.end_date}
              precision={entry.end_precision}
              circa={entry.end_circa}
              onChange={(next) =>
                update(index, { end_date: next.value, end_precision: next.precision, end_circa: next.circa })
              }
            />
          </div>
          <button
            type="button"
            className="btn-secondary btn-sm inline-flex items-center gap-1 rounded-md"
            onClick={() => onChange(value.filter((_, i) => i !== index))}
          >
            <Trash2 className="h-4 w-4" aria-hidden="true" />
            Remove name
          </button>
        </fieldset>
      ))}
      <button
        type="button"
        className="btn-secondary btn-sm inline-flex items-center gap-1 rounded-md"
        disabled={disabled}
        onClick={() => onChange([...value, blankStationName()])}
      >
        <Plus className="h-4 w-4" aria-hidden="true" />
        Add a name
      </button>
    </div>
  );
};
