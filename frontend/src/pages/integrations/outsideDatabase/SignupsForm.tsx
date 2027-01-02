/**
 * Which tables of the other database hold the events and who signed up.
 * Filled in with a guess from the names; nothing is stored until the person
 * has seen a preview.
 */

import React, { useState } from 'react';
import { FormField } from '../../../components/ux';
import { useUnsavedChanges } from '../../../hooks/useUnsavedChanges';
import { outsideDatabaseService } from '../../../modules/integrations/services/outsideDatabaseApi';
import type {
  OutsideDatabaseOverview,
  SignupsMapping,
  SignupsPullSave,
  SignupsPullView,
  SignupsReading,
} from '../../../modules/integrations/types/outsideDatabase';
import { countOf } from '../../../utils/countOf';
import { getErrorMessage } from '../../../utils/errorHandling';
import { ColumnSelect } from './ColumnSelect';
import { FormGroup } from './FormGroup';
import { MemberFields } from './MemberFields';
import { OutsideEventList } from './OutsideEventList';
import { SignupAnswerFields } from './SignupAnswerFields';
import { SignupCounts } from './SignupCounts';
import { TableSelect } from './TableSelect';
import { missingFromSignups, signupsForTable, startingSignups } from './signupsMapping';

interface SignupsFormProps {
  overview: OutsideDatabaseOverview;
  pull: SignupsPullView | null;
  onPull: (setup: SignupsPullSave) => Promise<void>;
  onCancel: (() => void) | null;
}

const TWO_COLUMNS = 'grid gap-4 sm:grid-cols-2';

export const SignupsForm: React.FC<SignupsFormProps> = ({ overview, pull, onPull, onCancel }) => {
  const [initial] = useState<SignupsPullSave>(() =>
    pull
      ? { source_system: pull.source_system, mapping: pull.mapping }
      : { source_system: '', mapping: startingSignups(overview.suggested_signups) }
  );
  const [sourceSystem, setSourceSystem] = useState(initial.source_system);
  const [mapping, setMapping] = useState<SignupsMapping>(initial.mapping);
  const [preview, setPreview] = useState<SignupsReading | null>(null);
  const [busy, setBusy] = useState<'preview' | 'pull' | null>(null);
  const [error, setError] = useState<string | null>(null);

  const locked = pull?.locked ?? false;
  const table = overview.tables.find((t) => t.name === mapping.table);
  const eventTable = overview.tables.find((t) => t.name === mapping.event_table);
  const setup: SignupsPullSave = { source_system: sourceSystem.trim(), mapping };

  useUnsavedChanges({ hasChanges: sourceSystem !== initial.source_system || mapping !== initial.mapping });

  // A preview describes the set-up it was made from, so any change retires it.
  const change = (changes: Partial<SignupsMapping>) => {
    setMapping((current) => ({ ...current, ...changes }));
    setPreview(null);
    setError(null);
  };

  const run = async (what: 'preview' | 'pull', action: () => Promise<void>) => {
    const missing = missingFromSignups(sourceSystem, mapping);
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
        void run('preview', async () => setPreview(await outsideDatabaseService.previewSignups(setup)));
      }}
    >
      {!pull && overview.suggested_signups && (
        <p className="alert-info">
          The choices below are a guess from the names in the other database. Check each one before you preview.
        </p>
      )}
      <div className={TWO_COLUMNS}>
        <FormField
          label="Name of the other application"
          required
          hint={locked ? 'Fixed, because sign-ups have come over under this name.' : undefined}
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
        <TableSelect
          label="Table that holds the sign-ups"
          tables={overview.tables}
          value={mapping.table}
          disabled={locked}
          hint={locked ? 'Fixed, because sign-ups have come over from it.' : undefined}
          onChange={(name) => change(signupsForTable(mapping, name))}
        />
      </div>

      {mapping.table && (
        <>
          <div className={TWO_COLUMNS}>
            <ColumnSelect
              label="Sign-up ID"
              table={table}
              value={mapping.id_column}
              none="None, each member signs up once per event"
              disabled={locked}
              hint="Different on every row. It keeps a sign-up from coming over twice."
              onChange={(id_column) => change({ id_column })}
            />
            <ColumnSelect
              label="Column that points to an event"
              table={table}
              value={mapping.event_column || null}
              required
              onChange={(column) => change({ event_column: column ?? '' })}
            />
          </div>

          <FormGroup title="The events">
            <div className={TWO_COLUMNS}>
              <TableSelect
                label="Table that lists the events"
                tables={overview.tables}
                value={mapping.event_table}
                onChange={(event_table) =>
                  change({
                    event_table,
                    event_key: '',
                    event_title_column: '',
                    event_start_column: '',
                    event_date_column: null,
                  })
                }
              />
              <ColumnSelect
                label="Event ID"
                table={eventTable}
                value={mapping.event_key || null}
                required
                onChange={(column) => change({ event_key: column ?? '' })}
              />
              <ColumnSelect
                label="Event name"
                table={eventTable}
                value={mapping.event_title_column || null}
                required
                onChange={(column) => change({ event_title_column: column ?? '' })}
              />
              <ColumnSelect
                label="Event start"
                table={eventTable}
                value={mapping.event_start_column || null}
                required
                onChange={(column) => change({ event_start_column: column ?? '' })}
              />
              <ColumnSelect
                label="Event date"
                table={eventTable}
                value={mapping.event_date_column}
                hint="Only if the start has no date in it."
                onChange={(event_date_column) => change({ event_date_column })}
              />
              <FormField
                label="Event times are written in"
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
            </div>
          </FormGroup>

          <FormGroup title="Who signed up">
            <MemberFields tables={overview.tables} table={table} value={mapping} onChange={change} />
          </FormGroup>

          <FormGroup title="What they answered">
            <SignupAnswerFields table={table} mapping={mapping} onChange={change} />
          </FormGroup>
        </>
      )}

      {error && (
        <p className="alert-danger" role="alert">
          {error}
        </p>
      )}

      <div className="flex flex-wrap gap-3">
        <button type="submit" className={preview ? 'btn-secondary' : 'btn-primary'} disabled={busy !== null}>
          {busy === 'preview' ? 'Reading the sign-ups…' : preview ? 'Preview again' : 'Preview'}
        </button>
        {onCancel && (
          <button type="button" className="btn-secondary" disabled={busy !== null} onClick={onCancel}>
            Cancel
          </button>
        )}
      </div>

      {preview && (
        <section className="card-secondary space-y-4 p-4" aria-labelledby="signups-preview-heading">
          <div role="status">
            <h3 id="signups-preview-heading" className="text-theme-text-primary text-base font-semibold">
              {preview.counts.new_signups === 0
                ? 'No sign-ups to bring over yet'
                : `${countOf(preview.counts.new_signups, 'sign-up')} to bring over`}
            </h3>
            <p className="text-theme-text-secondary mt-1 text-sm">
              {countOf(preview.counts.events, 'upcoming event')} there, {preview.counts.events_linked} matched to one
              here. Past events are left alone.
            </p>
          </div>
          <SignupCounts counts={preview.counts} />
          <OutsideEventList events={preview.events} />
          <button
            type="button"
            className="btn-primary"
            disabled={busy !== null}
            onClick={() => void run('pull', () => onPull(setup))}
          >
            {busy === 'pull' ? 'Bringing them over…' : 'Save and bring over'}
          </button>
        </section>
      )}
    </form>
  );
};
