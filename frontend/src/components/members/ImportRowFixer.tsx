import React, { useId, useState } from 'react';
import type { CSVMemberRow } from '../../types/member';
import { countOf } from '../../utils/countOf';

export type ImportColumn = keyof CSVMemberRow;

/** A cell the uploader can correct on the page, as it stands in the file. */
export interface FixableField {
  column: ImportColumn;
  value: string;
}

export interface RefusedRow {
  line: number;
  /** The member's name as far as the row gives one. */
  name?: string | undefined;
  reasons: string[];
  fields: FixableField[];
  /**
   * For a row shifted by an unquoted comma: the ways its address could read.
   * Offered for the uploader to choose, never assumed.
   */
  readings?: AddressReading[] | undefined;
}

/** A shifted row's address with the extra comma put back in `column`. */
export interface AddressReading {
  column: ImportColumn;
  street?: string | undefined;
  city?: string | undefined;
}

export interface RowCorrection {
  line: number;
  column: ImportColumn;
  value: string;
}

interface ImportRowFixerProps {
  rows: RefusedRow[];
  /** The values a column is limited to; undefined when it takes free text. */
  choicesFor: (column: ImportColumn) => string[] | undefined;
  onCorrect: (corrections: RowCorrection[]) => void;
  onChooseReading: (line: number, column: ImportColumn) => void;
  disabled: boolean;
  /** Other actions for the refused rows, shown beside the check button. */
  children?: React.ReactNode;
}

const keyOf = (line: number, column: ImportColumn): string => `${line}:${column}`;
const sameValue = (a: string, b: string): boolean => a.trim().toLowerCase() === b.trim().toLowerCase();

/**
 * The refused rows with the cells at fault open for correction. Nothing is
 * judged here: corrections go back to the page, which runs the same check the
 * file had, so a row leaves this list only by passing it.
 */
const ImportRowFixer: React.FC<ImportRowFixerProps> = ({
  rows,
  choicesFor,
  onCorrect,
  onChooseReading,
  disabled,
  children,
}) => {
  const baseId = useId();
  const [drafts, setDrafts] = useState<Map<string, RowCorrection>>(new Map());

  const setDraft = (corrections: RowCorrection[]) => {
    setDrafts((current) => {
      const next = new Map(current);
      corrections.forEach((correction) => next.set(keyOf(correction.line, correction.column), correction));
      return next;
    });
  };

  const handleSubmit = (event: React.FormEvent) => {
    event.preventDefault();
    if (disabled || drafts.size === 0) return;
    onCorrect([...drafts.values()]);
    setDrafts(new Map());
  };

  const renderField = (row: RefusedRow, { column, value }: FixableField) => {
    const id = `${baseId}-${row.line}-${column}`;
    const draft = drafts.get(keyOf(row.line, column))?.value;
    const current = draft ?? value;
    const choices = choicesFor(column);
    const change = (next: string) => setDraft([{ line: row.line, column, value: next }]);

    // The same wrong word is usually wrong on many rows: a rank exported as
    // "FF" is on every firefighter's.
    const others =
      choices && value && draft !== undefined && !sameValue(draft, value)
        ? rows.filter(
            (other) =>
              other.line !== row.line &&
              other.fields.some((field) => field.column === column && sameValue(field.value, value)) &&
              sameValue(drafts.get(keyOf(other.line, column))?.value ?? value, value)
          )
        : [];

    return (
      <div key={column} className="min-w-0">
        <label htmlFor={id} className="form-label">
          {column}
          <span className="sr-only">, line {row.line}</span>
        </label>
        {choices ? (
          <select
            id={id}
            value={current}
            onChange={(e) => change(e.target.value)}
            disabled={disabled}
            className="form-input-sm"
          >
            {value && !choices.includes(value) && <option value={value}>{value} (from the file)</option>}
            <option value="">Leave blank</option>
            {choices.map((choice) => (
              <option key={choice} value={choice}>
                {choice}
              </option>
            ))}
          </select>
        ) : (
          <input
            id={id}
            type="text"
            value={current}
            onChange={(e) => change(e.target.value)}
            disabled={disabled}
            autoComplete="off"
            className="form-input-sm"
          />
        )}
        {others.length > 0 && draft !== undefined && (
          <button
            type="button"
            onClick={() => setDraft(others.map((other) => ({ line: other.line, column, value: draft })))}
            disabled={disabled}
            className="touch-target-phone text-theme-text-primary mt-1 text-left text-sm font-medium underline"
          >
            Do the same for {countOf(others.length, 'other row')} with “{value}”
          </button>
        )}
      </div>
    );
  };

  return (
    <form onSubmit={handleSubmit}>
      <ul className="space-y-3">
        {rows.map((row) => (
          <li key={row.line} className="bg-theme-surface border-theme-surface-border rounded-lg border p-4 text-sm">
            <p className="text-theme-text-primary font-medium">
              <span>Line {row.line}</span>
              {row.name && <span className="text-theme-text-secondary font-normal"> · {row.name}</span>}
            </p>
            <ul className="text-theme-alert-danger-text mt-1 ml-4 list-disc wrap-anywhere">
              {row.reasons.map((reason, index) => (
                <li key={index}>{reason}</li>
              ))}
            </ul>
            {row.readings && row.readings.length > 0 && (
              <div role="group" aria-label={`Correct address for line ${row.line}`} className="mt-3">
                <p className="text-theme-text-primary">Choose the correct address:</p>
                <div className="mt-2 flex flex-wrap gap-2">
                  {row.readings.map(({ column, street, city }) => (
                    <button
                      key={column}
                      type="button"
                      onClick={() => onChooseReading(row.line, column)}
                      disabled={disabled}
                      className="btn-secondary text-left wrap-anywhere"
                    >
                      {[street && `street “${street}”`, city && `city “${city}”`].filter(Boolean).join(', ')}
                    </button>
                  ))}
                </div>
              </div>
            )}
            {row.fields.length > 0 && (
              <div className="mt-3 grid gap-3 sm:grid-cols-2">{row.fields.map((field) => renderField(row, field))}</div>
            )}
          </li>
        ))}
      </ul>
      <div className="mt-4 flex flex-wrap items-center gap-3">
        {rows.some((row) => row.fields.length > 0) && (
          <button type="submit" disabled={disabled || drafts.size === 0} className="btn-primary">
            {drafts.size > 0 ? `Check ${countOf(drafts.size, 'Correction')}` : 'Check Corrections'}
          </button>
        )}
        {children}
      </div>
    </form>
  );
};

export default ImportRowFixer;
