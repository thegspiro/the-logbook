/**
 * Which column of the file feeds which import field, and the time zone the
 * file is read in.
 *
 * The mapping is detected from the header row at upload and corrected here
 * for exports whose headers the import does not recognise; changing it
 * re-reads every row from the cells as uploaded, keeping any per-row edits.
 * The time zone is shown, not chosen: files are read only in the
 * department's zone (owner decision, 2026-12-20).
 */

import React, { useEffect, useState } from 'react';
import type {
  HistoryImportDetail,
  HistoryImportSettingsUpdate,
} from '../../../../modules/scheduling/types/historyImport';
import { callTypeField, HISTORY_IMPORT_FIELD_LABELS } from '../../../../modules/scheduling/types/historyImport';
import { useTimezone } from '../../../../hooks/useTimezone';
import { zoneLabel } from './historyImportTimezones';

interface ReviewColumnsProps {
  detail: HistoryImportDetail;
  busy: boolean;
  onSettings: (payload: HistoryImportSettingsUpdate) => void;
}

const ReviewColumns: React.FC<ReviewColumnsProps> = ({ detail, busy, onSettings }) => {
  const sessionZone = useTimezone();
  // The server's answer wins: the session's copy is not refreshed when the
  // department's zone is changed in Settings.
  const departmentZone = detail.department_timezone || sessionZone;
  // A draft uploaded before the department's zone was corrected must be
  // re-read before the server will commit it. A historical import batch
  // follows its parent import's zone instead.
  const staleZone = !detail.import.historical_import_id && detail.import.timezone !== departmentZone;
  const [mapping, setMapping] = useState<Record<string, string>>(detail.column_mapping);

  useEffect(() => {
    setMapping(detail.column_mapping);
  }, [detail.column_mapping]);

  const dirty = JSON.stringify(mapping) !== JSON.stringify(detail.column_mapping);
  const used = new Set(Object.values(mapping));
  // Calls counted by type, one column per department call type. They replace
  // the single Calls column rather than adding to it.
  const callFields = (detail.call_types ?? []).map((t) => ({
    field: callTypeField(t.slug),
    label: `${t.label} calls`,
  }));
  const fields = [
    ...detail.fields.map((field) => ({ field, label: HISTORY_IMPORT_FIELD_LABELS[field] ?? field })),
    ...callFields,
  ];

  return (
    <section aria-labelledby="review-columns-heading" className="space-y-4">
      <div className="card p-4">
        <h2 id="review-columns-heading" className="text-theme-text-primary text-lg font-semibold">
          Time zone
        </h2>
        <p className="text-theme-text-secondary text-sm">
          Times are read in {zoneLabel(detail.import.timezone)}
          {detail.import.timezone === departmentZone ? ", the department's time zone." : '.'} If the hours look an hour
          or more off, the file was written in another zone: export it again in the department's and upload it.
        </p>
        {staleZone && (
          <div className="alert-warning split-row mt-3 gap-3 rounded-lg p-3 text-sm sm:items-center">
            <p>
              This file was read in {zoneLabel(detail.import.timezone)}, but the department's time zone is now{' '}
              {zoneLabel(departmentZone)}. Re-read it in that zone and check the times before committing. Matches to
              shifts already on the schedule are asked again, since the times move.
            </p>
            <button
              type="button"
              className="btn-primary shrink-0"
              disabled={busy}
              onClick={() => onSettings({ timezone: departmentZone })}
            >
              Re-read in {zoneLabel(departmentZone)}
            </button>
          </div>
        )}
      </div>

      <form
        className="card p-4"
        aria-labelledby="review-columns-mapping-heading"
        onSubmit={(e) => {
          e.preventDefault();
          const payload: Record<string, string | null> = {};
          for (const { field } of fields) payload[field] = mapping[field] || null;
          onSettings({ column_mapping: payload });
        }}
      >
        <h2 id="review-columns-mapping-heading" className="text-theme-text-primary text-lg font-semibold">
          Columns
        </h2>
        <p className="text-theme-text-secondary mb-4 text-sm">
          A member needs a name, ID, email or username; every row needs a unit, a start time and an end time, and a date
          unless the start time column carries one. Map calls either as one total or by type, not both.
        </p>
        <div className="field-grid gap-4">
          {fields.map(({ field, label }) => {
            const id = `column-${field.replace(':', '-')}`;
            const current = mapping[field] ?? '';
            return (
              <div key={field}>
                <label htmlFor={id} className="form-label">
                  {label}
                </label>
                <select
                  id={id}
                  className="form-input"
                  value={current}
                  disabled={busy}
                  onChange={(e) => {
                    const header = e.target.value;
                    const next = Object.fromEntries(Object.entries(mapping).filter(([key]) => key !== field));
                    setMapping(header ? { ...next, [field]: header } : next);
                  }}
                >
                  <option value="">Not in this file</option>
                  {detail.headers.map((header) => (
                    <option key={header} value={header} disabled={used.has(header) && header !== current}>
                      {header}
                    </option>
                  ))}
                </select>
              </div>
            );
          })}
        </div>
        <div className="mt-4 flex justify-end gap-2">
          <button
            type="button"
            className="btn-secondary"
            disabled={!dirty || busy}
            onClick={() => setMapping(detail.column_mapping)}
          >
            Reset
          </button>
          <button type="submit" className="btn-primary" disabled={!dirty || busy}>
            Save columns
          </button>
        </div>
      </form>
    </section>
  );
};

export default ReviewColumns;
