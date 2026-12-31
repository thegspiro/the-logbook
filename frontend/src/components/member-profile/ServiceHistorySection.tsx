/**
 * Length of service, stint by stint.
 *
 * Shown to the member and to members-managers only: a stint records how the
 * member left (including an involuntary drop), which colleagues have no call
 * to read. The backend enforces the same rule on the endpoint.
 *
 * Managers edit the whole list at once and save it in one request. A member
 * who has never left has no stored stints — the card shows the one implied by
 * their hire date — so correcting it and adding the earlier stint it overlaps
 * cannot be two separate saves without the first being invalid on its own.
 *
 * The first stint starts on the hire date, always, and the backend keeps the
 * two as one date. So the earliest row's start is the hire date, and the form
 * says when saving would change it.
 */

import React, { useCallback, useEffect, useState } from 'react';
import { Loader2, Pencil, Plus, Trash2 } from 'lucide-react';
import toast from 'react-hot-toast';
import { memberStatusService } from '../../services/api';
import { SeparationStatus } from '../../constants/enums';
import type { ServiceHistory, ServicePeriod, ServicePeriodInput } from '../../types/user';
import { formatDate, getTodayLocalDate } from '../../utils/dateFormatting';
import { getErrorMessage } from '../../utils/errorHandling';
import { blankToNull } from '../../utils/formValues';
import { formatServiceSpan, spanBetween, spanFromDays, spanServed } from '../../utils/serviceLength';

const SEPARATION_LABELS: Record<SeparationStatus, string> = {
  [SeparationStatus.DROPPED_VOLUNTARY]: 'Dropped (voluntary)',
  [SeparationStatus.DROPPED_INVOLUNTARY]: 'Dropped (involuntary)',
  [SeparationStatus.DECEASED]: 'Deceased',
};

interface EditRow {
  key: string;
  id: string | null;
  start: string;
  /** True on the stint that begins on the hire date, until the officer types another start. */
  onHireDate: boolean;
  end: string;
  separation: SeparationStatus | '';
  counts: boolean;
  notes: string;
}

let rowSeq = 0;
const nextKey = () => `row-${String(++rowSeq)}`;

function toRow(p: ServicePeriod): EditRow {
  return {
    key: p.id ?? nextKey(),
    id: p.id,
    start: p.start_date ?? '',
    onHireDate: p.start_is_hire_date,
    end: p.end_date ?? '',
    separation: p.separation_status ?? '',
    counts: p.counts_toward_service,
    notes: p.notes ?? '',
  };
}

/** Every field on every row: the save replaces the list, so nothing may be omitted. */
function toInput(row: EditRow, hireDate: string | null): ServicePeriodInput {
  const end = blankToNull(row.end);
  return {
    ...(row.id ? { id: row.id } : {}),
    // An untouched hire-date start goes as null, "whatever the hire date is now".
    // Sending the date loaded would undo a correction another officer made since.
    // With no hire date there is nothing to refer to, so the date shown is sent.
    start_date: row.onHireDate && hireDate !== null ? null : blankToNull(row.start),
    end_date: end,
    counts_toward_service: row.counts,
    separation_status: end && row.separation ? row.separation : null,
    notes: blankToNull(row.notes),
  };
}

/** The row whose start is the hire date: the earliest, ISO dates sorting as text. */
function firstStint(rows: EditRow[]): EditRow | undefined {
  return rows.filter((r) => r.start).sort((a, b) => a.start.localeCompare(b.start))[0];
}

interface Draft {
  rows: EditRow[];
  revision: string;
  /** The hire date the first start was drafted against. */
  hireDate: string | null;
}

/**
 * The draft after the history is read again. Edits in progress stay. Only a
 * start still on the hire date follows it, and only then has the draft taken
 * the new date into account: a start the officer typed was meant to replace
 * the date they saw, and the save is refused if that has changed. While the
 * hire date is blank the start keeps the date it shows.
 */
function followHireDate(draft: Draft, history: ServiceHistory): Draft {
  // With no start entered yet, there is none drafted against the older date.
  const unstarted = draft.rows.every((r) => !r.start);
  if (!unstarted && !draft.rows.some((r) => r.onHireDate)) return draft;
  const hireDate = history.hire_date;
  return {
    ...draft,
    hireDate,
    rows: draft.rows.map((r) => (r.onHireDate ? { ...r, start: hireDate ?? r.start } : r)),
  };
}

interface ServiceHistorySectionProps {
  userId: string;
  canEdit: boolean;
  tz: string;
  /** Changes with the member's status and hire date, which both change what is shown. */
  refreshKey?: string | undefined;
  /** Called after a save, which can change the member's hire date. */
  onSaved?: (() => void) | undefined;
  /** Called with what is shown whenever it is read or changed, so a summary elsewhere on the page needs no request of its own. */
  onLoaded?: ((history: ServiceHistory) => void) | undefined;
}

export const ServiceHistorySection: React.FC<ServiceHistorySectionProps> = ({
  userId,
  canEdit,
  tz,
  refreshKey,
  onSaved,
  onLoaded,
}) => {
  const today = getTodayLocalDate(tz);
  const [history, setHistory] = useState<ServiceHistory | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState<Draft>({ rows: [], revision: '', hireDate: null });
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const { rows } = draft;
  const setRows = (change: (prev: EditRow[]) => EditRow[]) =>
    setDraft((prev) => ({ ...prev, rows: change(prev.rows) }));

  const load = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const next = await memberStatusService.getServiceHistory(userId);
      setHistory(next);
      setDraft((prev) => followHireDate(prev, next));
    } catch (err: unknown) {
      setLoadError(getErrorMessage(err, 'Unable to load service history.'));
    } finally {
      setLoading(false);
    }
  }, [userId]);

  useEffect(() => {
    if (history) onLoaded?.(history);
  }, [history, onLoaded]);

  useEffect(() => setEditing(false), [userId]);

  useEffect(() => {
    void load();
  }, [load, refreshKey]);

  const startEditing = () => {
    if (!history) return;
    setDraft({ rows: history.periods.map(toRow), revision: history.revision, hireDate: history.hire_date });
    setSaveError(null);
    setEditing(true);
  };

  const updateRow = (key: string, changes: Partial<EditRow>) =>
    setRows((prev) => prev.map((r) => (r.key === key ? { ...r, ...changes } : r)));

  const addRow = () =>
    setRows((prev) => [
      ...prev,
      {
        key: nextKey(),
        id: null,
        start: '',
        onHireDate: false,
        end: '',
        separation: '',
        counts: true,
        notes: '',
      },
    ]);

  const save = async () => {
    const missingStart = rows.some((r) => !r.start);
    if (missingStart) {
      setSaveError('Every stint needs a start date.');
      return;
    }
    setSaving(true);
    setSaveError(null);
    try {
      setHistory(
        await memberStatusService.replaceServicePeriods(
          userId,
          rows.map((r) => toInput(r, draft.hireDate)),
          draft.revision,
          draft.hireDate
        )
      );
      setEditing(false);
      toast.success('Service history saved');
      onSaved?.();
    } catch (err: unknown) {
      setSaveError(getErrorMessage(err, 'Unable to save service history.'));
    } finally {
      setSaving(false);
    }
  };

  const first = firstStint(rows);
  const hireDateChanges = first !== undefined && first.start !== history?.hire_date;

  return (
    <div className="card p-6">
      <div className="mb-4 flex items-center justify-between gap-2">
        <h2 className="text-theme-text-primary text-lg font-semibold">Service History</h2>
        {canEdit && history && !editing && (
          <button
            type="button"
            onClick={startEditing}
            className="btn-secondary inline-flex items-center gap-1.5 text-sm"
            aria-label="Edit service history"
          >
            <Pencil className="h-3.5 w-3.5" />
            Edit
          </button>
        )}
      </div>

      {loading ? (
        <div className="flex justify-center py-4" role="status" aria-live="polite">
          <Loader2 className="text-theme-text-muted h-5 w-5 animate-spin" />
        </div>
      ) : loadError || !history ? (
        <p className="text-sm text-red-600 dark:text-red-400">{loadError ?? 'Unable to load service history.'}</p>
      ) : editing ? (
        <div className="space-y-4">
          <p className="text-theme-text-muted text-sm">
            Record each continuous stint of membership. Time between stints is not counted. Leave the end date blank for
            the stint the member is serving now. The first stint always starts on the hire date.
          </p>
          {rows.length === 0 && (
            <p className="text-theme-text-muted text-sm">
              No stints recorded. Saving an empty list calculates service from the hire date.
            </p>
          )}
          {rows.map((row, index) => (
            <fieldset
              key={row.key}
              className="border-theme-surface-border m-0 min-w-0 space-y-3 rounded-lg border p-3"
              disabled={saving}
            >
              <legend className="text-theme-text-secondary px-1 text-xs font-medium uppercase">
                Stint {index + 1}
              </legend>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label htmlFor={`${row.key}-start`} className="form-label">
                    Start
                  </label>
                  <input
                    id={`${row.key}-start`}
                    type="date"
                    className="form-input"
                    max={today}
                    aria-describedby={row.key === first?.key ? `${row.key}-start-help` : undefined}
                    value={row.start}
                    onChange={(e) => updateRow(row.key, { start: e.target.value, onHireDate: false })}
                  />
                  {row.key === first?.key && (
                    <p id={`${row.key}-start-help`} className="text-theme-text-muted mt-1 text-xs">
                      First stint: this is also the hire date.
                    </p>
                  )}
                </div>
                <div>
                  <label htmlFor={`${row.key}-end`} className="form-label">
                    End <span className="text-theme-text-muted font-normal">(blank if still serving)</span>
                  </label>
                  <input
                    id={`${row.key}-end`}
                    type="date"
                    className="form-input"
                    max={today}
                    value={row.end}
                    onChange={(e) => updateRow(row.key, { end: e.target.value })}
                  />
                </div>
                <div>
                  <label htmlFor={`${row.key}-separation`} className="form-label">
                    How it ended
                  </label>
                  <select
                    id={`${row.key}-separation`}
                    className="form-input"
                    disabled={!row.end}
                    value={row.end ? row.separation : ''}
                    onChange={(e) => updateRow(row.key, { separation: e.target.value as SeparationStatus | '' })}
                  >
                    <option value="">Not recorded</option>
                    {Object.values(SeparationStatus).map((s) => (
                      <option key={s} value={s}>
                        {SEPARATION_LABELS[s]}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label htmlFor={`${row.key}-notes`} className="form-label">
                    Notes <span className="text-theme-text-muted font-normal">(optional)</span>
                  </label>
                  <input
                    id={`${row.key}-notes`}
                    type="text"
                    className="form-input"
                    maxLength={2000}
                    value={row.notes}
                    onChange={(e) => updateRow(row.key, { notes: e.target.value })}
                  />
                </div>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label className="text-theme-text-secondary flex items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    className="form-checkbox"
                    checked={row.counts}
                    onChange={(e) => updateRow(row.key, { counts: e.target.checked })}
                  />
                  Counts toward length of service
                </label>
                <button
                  type="button"
                  onClick={() => setRows((prev) => prev.filter((r) => r.key !== row.key))}
                  className="btn-icon text-red-700 dark:text-red-400"
                  aria-label={`Remove stint ${String(index + 1)}`}
                  title="Remove stint"
                >
                  <Trash2 className="h-4 w-4" />
                </button>
              </div>
            </fieldset>
          ))}
          <button
            type="button"
            onClick={addRow}
            disabled={saving}
            className="btn-secondary inline-flex items-center gap-1.5 text-sm"
          >
            <Plus className="h-4 w-4" />
            Add stint
          </button>
          {hireDateChanges && (
            <p role="status" className="alert-warning text-theme-text-secondary text-sm">
              {history.hire_date
                ? `Saving changes the hire date from ${formatDate(history.hire_date, tz)} to ${formatDate(first.start, tz)}.`
                : `Saving sets the hire date to ${formatDate(first.start, tz)}.`}
            </p>
          )}
          {saveError && (
            <p role="alert" className="text-sm text-red-600 dark:text-red-400">
              {saveError}
            </p>
          )}
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setEditing(false)} disabled={saving} className="btn-secondary">
              Cancel
            </button>
            <button
              type="button"
              onClick={() => void save()}
              disabled={saving}
              className="btn-primary inline-flex items-center gap-2"
            >
              {saving && <Loader2 className="h-4 w-4 animate-spin" />}
              Save history
            </button>
          </div>
        </div>
      ) : (
        <div className="space-y-4">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="bg-theme-surface-secondary rounded-lg p-3">
              <p className="text-theme-text-muted text-xs font-medium uppercase">Credited service</p>
              <p className="text-theme-text-primary mt-1 text-lg font-semibold">
                {history.effective_service_start
                  ? formatServiceSpan(spanBetween(history.effective_service_start, today))
                  : 'Not known'}
              </p>
            </div>
            {history.prior_days > 0 && (
              <div className="bg-theme-surface-secondary rounded-lg p-3">
                <p className="text-theme-text-muted text-xs font-medium uppercase">Prior service (not counted)</p>
                <p className="text-theme-text-primary mt-1 text-lg font-semibold">
                  {formatServiceSpan(spanFromDays(history.prior_days, today))}
                </p>
              </div>
            )}
          </div>

          {!history.is_recorded && (
            <p className="text-theme-text-muted text-sm">
              {history.hire_date
                ? 'Calculated from the hire date. No time away is recorded.'
                : 'No hire date or service stints are on file.'}
              {history.is_estimated && ' The end of service is estimated from the last status change.'}
            </p>
          )}

          {history.periods.length > 0 && (
            <ul className="divide-theme-surface-border divide-y" aria-label="Service stints">
              {history.periods.map((p, index) => (
                <li key={p.id ?? `implicit-${String(index)}`} className="py-2 text-sm">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-theme-text-primary">
                      {p.start_date ? formatDate(p.start_date, tz) : 'Unknown start'} –{' '}
                      {p.end_date ? formatDate(p.end_date, tz) : 'present'}
                    </span>
                    <span className="text-theme-text-secondary">
                      {formatServiceSpan(spanServed(p.days, p.end_date, today))}
                    </span>
                  </div>
                  <div className="text-theme-text-muted mt-0.5 flex flex-wrap gap-x-3 text-xs">
                    {p.separation_status && <span>{SEPARATION_LABELS[p.separation_status]}</span>}
                    {!p.counts_toward_service && (
                      <span className="font-medium text-amber-800 dark:text-amber-300">Not counted</span>
                    )}
                    {p.notes && <span>{p.notes}</span>}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
};

export default ServiceHistorySection;
