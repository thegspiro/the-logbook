/**
 * Hours from the other application: set up once, reviewed the first time, then
 * nightly if the department wants it.
 */

import React, { useCallback, useEffect, useState } from 'react';
import toast from 'react-hot-toast';
import { Link, useNavigate } from 'react-router';
import { SettingsToggle } from '../../../components/settings/SettingsToggle';
import { LoadFailedNotice } from '../../../components/training/LoadFailedNotice';
import { useTimezone } from '../../../hooks/useTimezone';
import { outsideDatabaseService } from '../../../modules/integrations/services/outsideDatabaseApi';
import type {
  HoursPullSave,
  HoursPullView,
  OutsideDatabaseOverview,
} from '../../../modules/integrations/types/outsideDatabase';
import { countOf } from '../../../utils/countOf';
import { formatDateTime } from '../../../utils/dateFormatting';
import { getErrorMessage } from '../../../utils/errorHandling';
import { HoursForm } from './HoursForm';
import { leftOut } from './hoursMapping';

const importPath = (importId: string) => `/integrations/historical-import/${importId}`;

interface HoursSectionProps {
  overview: OutsideDatabaseOverview | null;
  looking: boolean;
  onLook: () => void;
  /** Called after a pull, which can find new differences. */
  onPulled: () => void;
}

export const HoursSection: React.FC<HoursSectionProps> = ({ overview, looking, onLook, onPulled }) => {
  const navigate = useNavigate();
  const [pull, setPull] = useState<HoursPullView | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [loadFailed, setLoadFailed] = useState(false);
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoadFailed(false);
    try {
      setPull((await outsideDatabaseService.getHours()).pull);
      setLoaded(true);
    } catch {
      setLoadFailed(true);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const bringOver = async () => {
    const result = await outsideDatabaseService.pullHours();
    if (result.import_id) {
      void navigate(importPath(result.import_id));
      return;
    }
    toast.success('Nothing new to bring over');
    onPulled();
    await load();
  };

  const save = async (setup: HoursPullSave) => {
    setPull((await outsideDatabaseService.saveHours(setup)).pull);
  };

  const act = async (action: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await action();
    } catch (err: unknown) {
      setError(getErrorMessage(err, 'That did not work. Try again.'));
    } finally {
      setBusy(false);
    }
  };

  const setNightly = (nightly: boolean) =>
    act(async () => {
      setPull((await outsideDatabaseService.setNightly(nightly)).pull);
      toast.success(nightly ? 'Nightly pulls are on' : 'Nightly pulls are off');
    });

  const showForm = overview !== null && overview.tables.length > 0 && (editing || !pull);

  return (
    <section className="card p-4 sm:p-6" aria-labelledby="outside-hours-heading">
      <h2 id="outside-hours-heading" className="text-theme-text-primary text-lg font-semibold">
        Hours
      </h2>
      {loadFailed ? (
        <LoadFailedNotice message="The hours set-up could not be loaded." onRetry={() => void load()} />
      ) : !loaded ? (
        <p className="text-theme-text-secondary mt-1 text-sm" role="status">
          Loading
        </p>
      ) : (
        <>
          {pull && !editing && (
            <HoursStatus
              pull={pull}
              busy={busy || looking}
              onPull={() => void act(bringOver)}
              onNightly={(next) => void setNightly(next)}
              onEdit={() => {
                setEditing(true);
                if (!overview) onLook();
              }}
            />
          )}
          {error && (
            <p className="alert-danger mt-4" role="alert">
              {error}
            </p>
          )}
          {!pull && !overview && (
            <p className="text-theme-text-secondary mt-1 text-sm">
              Choose Look inside above first. Then you say which table holds the hours, preview them, and bring them
              over for review.
            </p>
          )}
          {editing && !overview && (
            <div className="mt-2 space-y-3">
              <p className="text-theme-text-secondary text-sm" role="status">
                {looking ? 'Reading the tables' : 'The tables could not be read. See above.'}
              </p>
              {!looking && (
                <button type="button" className="btn-secondary" onClick={() => setEditing(false)}>
                  Cancel
                </button>
              )}
            </div>
          )}
          {showForm && (
            <HoursForm
              overview={overview}
              pull={pull}
              onPull={async (setup) => {
                await save(setup);
                await bringOver();
                setEditing(false);
              }}
              onSave={async (setup) => {
                await save(setup);
                setEditing(false);
                toast.success('Saved');
              }}
              onCancel={pull ? () => setEditing(false) : null}
            />
          )}
        </>
      )}
    </section>
  );
};

interface HoursStatusProps {
  pull: HoursPullView;
  busy: boolean;
  onPull: () => void;
  onNightly: (next: boolean) => void;
  onEdit: () => void;
}

const HoursStatus: React.FC<HoursStatusProps> = ({ pull, busy, onPull, onNightly, onEdit }) => {
  const tz = useTimezone();
  const counts = pull.last_counts;
  const unanswered = Object.keys(counts?.new_activities ?? {});
  const canGoNightly = pull.nightly || pull.approved_kinds.length > 0;
  return (
    <div className="mt-1 space-y-4">
      <p className="text-theme-text-secondary text-sm wrap-anywhere">
        From {pull.mapping.table} in {pull.source_system}.{' '}
        {pull.last_run_at ? `Last read ${formatDateTime(pull.last_run_at, tz)}.` : 'Not read yet.'}
      </p>
      {pull.last_error && <p className="alert-danger">{pull.last_error}</p>}
      {counts && (
        <div className="text-theme-text-secondary text-sm">
          <p className="text-theme-text-primary font-medium">
            {counts.new_rows === 0
              ? 'Nothing was new.'
              : pull.last_imported === null
                ? `${countOf(counts.new_rows, 'new row')} came over.`
                : `${countOf(pull.last_imported, 'new row')} imported.`}{' '}
            {pull.waiting > 0 && `${countOf(pull.waiting, 'row')} waiting for your review.`}
          </p>
          <ul className="list-disc pl-5">
            {leftOut({ ...counts, known_rows: 0 }).map((line) => (
              <li key={line}>{line}</li>
            ))}
            {counts.unreadable > 0 && <li>{countOf(counts.unreadable, 'row')} could not be read.</li>}
          </ul>
        </div>
      )}
      {unanswered.length > 0 && (
        <p className="alert-warning wrap-anywhere">
          Not brought over, because you have not said what they are: {unanswered.join(', ')}. Choose Change set-up to
          answer.
        </p>
      )}
      <div className="flex flex-wrap gap-3">
        {pull.review_import_id && (
          <Link to={importPath(pull.review_import_id)} className="btn-primary">
            Review the import
          </Link>
        )}
        <button
          type="button"
          className={pull.review_import_id ? 'btn-secondary' : 'btn-primary'}
          disabled={busy}
          onClick={onPull}
        >
          {busy ? 'Working…' : 'Check for new hours'}
        </button>
        <button type="button" className="btn-secondary" disabled={busy} onClick={onEdit}>
          Change set-up
        </button>
      </div>
      <div className="border-theme-surface-border flex items-start justify-between gap-4 border-t pt-4">
        <div className="min-w-0">
          <p className="text-theme-text-primary text-sm font-medium">Bring new hours over every night</p>
          <p className="text-theme-text-secondary text-sm">
            {canGoNightly
              ? 'Kinds of hours you have already imported from here are added on their own. Anything else waits for your review.'
              : 'Available once you have reviewed and imported the first hours.'}
          </p>
        </div>
        <SettingsToggle
          label="Bring new hours over every night"
          checked={pull.nightly}
          disabled={busy || !canGoNightly}
          onChange={onNightly}
        />
      </div>
    </div>
  );
};
