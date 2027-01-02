/**
 * Which columns of the other database hold the hours. Filled in with a guess
 * from the names; nothing is stored until the person has seen a preview and
 * asked for the rows.
 */

import React, { useState } from 'react';
import { FormField } from '../../../components/ux';
import { useUnsavedChanges } from '../../../hooks/useUnsavedChanges';
import { outsideDatabaseService } from '../../../modules/integrations/services/outsideDatabaseApi';
import type {
  HoursMapping,
  HoursPreview,
  HoursPullSave,
  HoursPullView,
  OutsideDatabaseOverview,
} from '../../../modules/integrations/types/outsideDatabase';
import { getErrorMessage } from '../../../utils/errorHandling';
import { ColumnSelect } from './ColumnSelect';
import { HoursKindFields } from './HoursKindFields';
import { HoursPreviewPanel } from './HoursPreviewPanel';
import { bringsShifts, mappingForTable, missingFrom, startingMapping } from './hoursMapping';
import { useColumnValues } from './useColumnValues';

interface HoursFormProps {
  overview: OutsideDatabaseOverview;
  pull: HoursPullView | null;
  onPull: (setup: HoursPullSave) => Promise<void>;
  onSave: (setup: HoursPullSave) => Promise<void>;
  onCancel: (() => void) | null;
}

const Group: React.FC<{ title: string; children: React.ReactNode }> = ({ title, children }) => (
  <fieldset className="border-theme-surface-border border-t pt-4">
    <legend className="legend-inside text-theme-text-primary text-base font-semibold">{title}</legend>
    <div className="mt-2 space-y-4">{children}</div>
  </fieldset>
);

const TWO_COLUMNS = 'grid gap-4 sm:grid-cols-2';

export const HoursForm: React.FC<HoursFormProps> = ({ overview, pull, onPull, onSave, onCancel }) => {
  const [initial] = useState<HoursPullSave>(() =>
    pull
      ? { source_system: pull.source_system, mapping: pull.mapping }
      : { source_system: '', mapping: startingMapping(overview.suggested_hours) }
  );
  const [sourceSystem, setSourceSystem] = useState(initial.source_system);
  const [mapping, setMapping] = useState<HoursMapping>(initial.mapping);
  const [preview, setPreview] = useState<HoursPreview | null>(null);
  const [busy, setBusy] = useState<'preview' | 'pull' | 'save' | null>(null);
  const [error, setError] = useState<string | null>(null);

  const locked = pull?.locked ?? false;
  const table = overview.tables.find((t) => t.name === mapping.table);
  const memberTable = mapping.member_table ? overview.tables.find((t) => t.name === mapping.member_table) : table;
  const onlyValues = useColumnValues(mapping.table, mapping.only_column);
  const setup: HoursPullSave = { source_system: sourceSystem.trim(), mapping };

  useUnsavedChanges({ hasChanges: sourceSystem !== initial.source_system || mapping !== initial.mapping });

  // A preview describes the set-up it was made from, so any change retires it.
  const change = (changes: Partial<HoursMapping>) => {
    setMapping((current) => ({ ...current, ...changes }));
    setPreview(null);
    setError(null);
  };

  const run = async (what: 'preview' | 'pull' | 'save', action: () => Promise<void>) => {
    const missing = missingFrom(sourceSystem, mapping);
    if (missing) {
      setError(missing);
      return;
    }
    setBusy(what);
    setError(null);
    try {
      await action();
    } catch (err: unknown) {
      setError(getErrorMessage(err, 'That did not work. Try again.'));
    } finally {
      setBusy(null);
    }
  };

  return (
    <form
      className="mt-4 space-y-6"
      onSubmit={(e) => {
        e.preventDefault();
        void run('preview', async () => setPreview(await outsideDatabaseService.previewHours(setup)));
      }}
    >
      {!pull && overview.suggested_hours && (
        <p className="alert-info">
          The choices below are a guess from the names in the other database. Check each one before you preview.
        </p>
      )}
      <div className={TWO_COLUMNS}>
        <FormField
          label="Name of the other application"
          required
          hint={locked ? 'Fixed, because hours have come over under this name.' : 'Shown on the imports it makes.'}
          maxLength={100}
          count={sourceSystem.length}
        >
          {(field) => (
            <input
              {...field}
              type="text"
              className="form-input"
              value={sourceSystem}
              disabled={locked}
              onChange={(e) => {
                setSourceSystem(e.target.value);
                setPreview(null);
              }}
            />
          )}
        </FormField>
        <FormField
          label="Table that holds the hours"
          required
          hint={locked ? 'Fixed, because hours have come over from it.' : undefined}
        >
          {(field) => (
            <select
              {...field}
              className="form-input"
              value={mapping.table}
              disabled={locked}
              onChange={(e) => change(mappingForTable(mapping, e.target.value))}
            >
              <option value="">Choose a table</option>
              {mapping.table && !table && <option value={mapping.table}>{mapping.table} (no longer there)</option>}
              {overview.tables.map((t) => (
                <option key={t.name} value={t.name}>
                  {t.name}
                </option>
              ))}
            </select>
          )}
        </FormField>
      </div>

      {mapping.table && (
        <>
          <div className={TWO_COLUMNS}>
            <ColumnSelect
              label="Row ID"
              table={table}
              value={mapping.id_column || null}
              required
              disabled={locked}
              hint="Different on every row and never reused. It keeps a row from coming over twice."
              onChange={(column) => change({ id_column: column ?? '' })}
            />
          </div>

          <Group title="Who worked">
            <div className={TWO_COLUMNS}>
              <ColumnSelect
                label="Column that points to a member"
                table={table}
                value={mapping.link_column}
                none="None, the member is named on each row"
                onChange={(link_column) =>
                  change(link_column ? { link_column } : { link_column, member_table: null, member_key: null })
                }
              />
              {mapping.link_column && (
                <>
                  <FormField label="Table that lists the members" required>
                    {(field) => (
                      <select
                        {...field}
                        className="form-input"
                        value={mapping.member_table ?? ''}
                        onChange={(e) =>
                          change({
                            member_table: e.target.value || null,
                            member_key: null,
                            membership_number: null,
                            first_name: null,
                            last_name: null,
                            member_name: null,
                            email: null,
                          })
                        }
                      >
                        <option value="">Choose a table</option>
                        {overview.tables.map((t) => (
                          <option key={t.name} value={t.name}>
                            {t.name}
                          </option>
                        ))}
                      </select>
                    )}
                  </FormField>
                  <ColumnSelect
                    label="Column it matches there"
                    table={memberTable}
                    value={mapping.member_key}
                    required
                    onChange={(member_key) => change({ member_key })}
                  />
                </>
              )}
            </div>
            <p className="text-theme-text-secondary text-sm">
              Members are matched by membership number first, then email, then name. Choose every one that is there.
            </p>
            <div className={TWO_COLUMNS}>
              <ColumnSelect
                label="Membership number"
                table={memberTable}
                value={mapping.membership_number}
                onChange={(membership_number) => change({ membership_number })}
              />
              <ColumnSelect
                label="Email"
                table={memberTable}
                value={mapping.email}
                onChange={(email) => change({ email })}
              />
              <ColumnSelect
                label="First name"
                table={memberTable}
                value={mapping.first_name}
                onChange={(first_name) => change({ first_name })}
              />
              <ColumnSelect
                label="Last name"
                table={memberTable}
                value={mapping.last_name}
                onChange={(last_name) => change({ last_name })}
              />
              <ColumnSelect
                label="Full name"
                table={memberTable}
                value={mapping.member_name}
                hint="Only if first and last name share one column."
                onChange={(member_name) => change({ member_name })}
              />
            </div>
          </Group>

          <Group title="When">
            <div className={TWO_COLUMNS}>
              <ColumnSelect
                label="Start time"
                table={table}
                value={mapping.start_column}
                onChange={(start_column) => change({ start_column })}
              />
              <ColumnSelect
                label="End time"
                table={table}
                value={mapping.end_column}
                onChange={(end_column) => change({ end_column })}
              />
              <ColumnSelect
                label="Date"
                table={table}
                value={mapping.date_column}
                hint="Only if the start time has no date in it."
                onChange={(date_column) => change({ date_column })}
              />
              <FormField
                label="Times are written in"
                hint="Many applications store UTC. The preview shows which is right."
              >
                {(field) => (
                  <select
                    {...field}
                    className="form-input"
                    value={mapping.times_in}
                    onChange={(e) => change({ times_in: e.target.value === 'utc' ? 'utc' : 'department' })}
                  >
                    <option value="department">The department's own time</option>
                    <option value="utc">UTC</option>
                  </select>
                )}
              </FormField>
              <ColumnSelect
                label="Hours"
                table={table}
                value={mapping.hours_column}
                none="None, work them out from start and end"
                onChange={(hours_column) => change({ hours_column })}
              />
              {mapping.hours_column && (
                <FormField label="That column counts">
                  {(field) => (
                    <select
                      {...field}
                      className="form-input"
                      value={mapping.hours_unit}
                      onChange={(e) => change({ hours_unit: e.target.value === 'minutes' ? 'minutes' : 'hours' })}
                    >
                      <option value="hours">Hours</option>
                      <option value="minutes">Minutes</option>
                    </select>
                  )}
                </FormField>
              )}
            </div>
          </Group>

          <Group title="What kind of hours">
            <HoursKindFields key={mapping.table} table={table} mapping={mapping} onChange={change} />
          </Group>

          <Group title="Details">
            <div className={TWO_COLUMNS}>
              <ColumnSelect
                label="Note or description"
                table={table}
                value={mapping.description_column}
                onChange={(description_column) => change({ description_column })}
              />
              <ColumnSelect
                label="Class or training subject"
                table={table}
                value={mapping.subject_column}
                onChange={(subject_column) => change({ subject_column })}
              />
              {bringsShifts(mapping) && (
                <>
                  <ColumnSelect
                    label="Unit"
                    table={table}
                    value={mapping.unit_column}
                    onChange={(unit_column) => change({ unit_column })}
                  />
                  <FormField
                    label="Unit when a shift names none"
                    hint="The Logbook files every shift under a unit, such as Station 1."
                    maxLength={100}
                    count={mapping.default_unit?.length ?? 0}
                  >
                    {(field) => (
                      <input
                        {...field}
                        type="text"
                        className="form-input"
                        value={mapping.default_unit ?? ''}
                        onChange={(e) => change({ default_unit: e.target.value || null })}
                      />
                    )}
                  </FormField>
                  <ColumnSelect
                    label="Position"
                    table={table}
                    value={mapping.position_column}
                    onChange={(position_column) => change({ position_column })}
                  />
                </>
              )}
            </div>
          </Group>

          <Group title="Which rows">
            <div className={TWO_COLUMNS}>
              <FormField label="First date to bring over" optional hint="Leave empty for everything.">
                {(field) => (
                  <input
                    {...field}
                    type="date"
                    className="form-input"
                    value={mapping.start_from ?? ''}
                    onChange={(e) => change({ start_from: e.target.value || null })}
                  />
                )}
              </FormField>
              <ColumnSelect
                label="Only rows where this column"
                table={table}
                value={mapping.only_column}
                none="No limit"
                hint="Such as a status, to bring over approved hours only."
                onChange={(only_column) => change({ only_column, only_values: [] })}
              />
            </div>
            {mapping.only_column && (
              <fieldset>
                <legend className="form-label">holds one of these</legend>
                {onlyValues.error && (
                  <p className="alert-danger" role="alert">
                    {onlyValues.error}
                  </p>
                )}
                <div className="flex flex-wrap gap-x-6 gap-y-2">
                  {(onlyValues.values?.values ?? []).map(({ value }) => (
                    <label
                      key={value}
                      className="touch-target-phone flex items-center justify-start gap-2 text-sm wrap-anywhere"
                    >
                      <input
                        type="checkbox"
                        className="form-checkbox"
                        checked={mapping.only_values.includes(value)}
                        onChange={(e) =>
                          change({
                            only_values: e.target.checked
                              ? [...mapping.only_values, value]
                              : mapping.only_values.filter((kept) => kept !== value),
                          })
                        }
                      />
                      {value || '(blank)'}
                    </label>
                  ))}
                </div>
              </fieldset>
            )}
          </Group>
        </>
      )}

      {error && (
        <p className="alert-danger" role="alert">
          {error}
        </p>
      )}

      <div className="flex flex-wrap gap-3">
        <button type="submit" className={preview ? 'btn-secondary' : 'btn-primary'} disabled={busy !== null}>
          {busy === 'preview' ? 'Reading the hours…' : preview ? 'Preview again' : 'Preview'}
        </button>
        {onCancel && (
          <button type="button" className="btn-secondary" disabled={busy !== null} onClick={onCancel}>
            Cancel
          </button>
        )}
      </div>

      {preview && (
        <HoursPreviewPanel preview={preview}>
          {preview.counts.new_rows > 0 ? (
            <button
              type="button"
              className="btn-primary"
              disabled={busy !== null}
              onClick={() => void run('pull', () => onPull(setup))}
            >
              {busy === 'pull' ? 'Bringing them over…' : 'Save and bring over for review'}
            </button>
          ) : (
            <button
              type="button"
              className="btn-primary"
              disabled={busy !== null}
              onClick={() => void run('save', () => onSave(setup))}
            >
              {busy === 'save' ? 'Saving…' : 'Save'}
            </button>
          )}
        </HoursPreviewPanel>
      )}
    </form>
  );
};
