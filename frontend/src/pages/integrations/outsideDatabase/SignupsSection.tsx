/**
 * Event sign-ups from the other application: matched to the department's own
 * upcoming events, then recorded as members' answers. Nightly after a person
 * has brought them over once.
 */

import React, { useCallback, useEffect, useState } from 'react';
import toast from 'react-hot-toast';
import { SettingsToggle } from '../../../components/settings/SettingsToggle';
import { LoadFailedNotice } from '../../../components/training/LoadFailedNotice';
import { useTimezone } from '../../../hooks/useTimezone';
import { outsideDatabaseService } from '../../../modules/integrations/services/outsideDatabaseApi';
import type {
  EventDecision,
  OutsideDatabaseOverview,
  SignupsPullSave,
  SignupsPullView,
} from '../../../modules/integrations/types/outsideDatabase';
import { countOf } from '../../../utils/countOf';
import { formatDateTime } from '../../../utils/dateFormatting';
import { getErrorMessage } from '../../../utils/errorHandling';
import { OutsideEventList } from './OutsideEventList';
import { SignupCounts } from './SignupCounts';
import { SignupsForm } from './SignupsForm';

interface SignupsSectionProps {
  overview: OutsideDatabaseOverview | null;
  looking: boolean;
  onLook: () => void;
  /** Called after a pull, which can find new differences. */
  onPulled: () => void;
}

export const SignupsSection: React.FC<SignupsSectionProps> = ({ overview, looking, onLook, onPulled }) => {
  const [pull, setPull] = useState<SignupsPullView | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [loadFailed, setLoadFailed] = useState(false);
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoadFailed(false);
    try {
      setPull((await outsideDatabaseService.getSignups()).pull);
      setLoaded(true);
    } catch {
      setLoadFailed(true);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const bringOver = async () => {
    const { counts } = await outsideDatabaseService.pullSignups();
    toast.success(
      counts.new_signups > 0 ? `${countOf(counts.new_signups, 'sign-up')} brought over` : 'Nothing new to bring over'
    );
    onPulled();
    await load();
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
      setPull((await outsideDatabaseService.setSignupsNightly(nightly)).pull);
      toast.success(nightly ? 'Nightly sign-up pulls are on' : 'Nightly sign-up pulls are off');
    });

  const decide = (decision: EventDecision) =>
    act(async () => {
      setPull((await outsideDatabaseService.decideEvent(decision)).pull);
    });

  const showForm = overview !== null && overview.tables.length > 0 && (editing || !pull);

  return (
    <section className="card p-4 sm:p-6" aria-labelledby="outside-signups-heading">
      <h2 id="outside-signups-heading" className="text-theme-text-primary text-lg font-semibold">
        Event sign-ups
      </h2>
      {loadFailed ? (
        <LoadFailedNotice message="The sign-ups set-up could not be loaded." onRetry={() => void load()} />
      ) : !loaded ? (
        <p className="text-theme-text-secondary mt-1 text-sm" role="status">
          Loading
        </p>
      ) : (
        <>
          {pull && !editing && (
            <SignupsStatus
              pull={pull}
              busy={busy || looking}
              onPull={() => void act(bringOver)}
              onNightly={(next) => void setNightly(next)}
              onDecide={(decision) => void decide(decision)}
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
              Choose Look inside above first. Then you say which tables hold the events and the sign-ups. The Logbook
              matches their upcoming events to yours by name, date and time.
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
            <SignupsForm
              overview={overview}
              pull={pull}
              onPull={async (setup: SignupsPullSave) => {
                setPull((await outsideDatabaseService.saveSignups(setup)).pull);
                // Saved from here on, so a pull that fails is reported beside
                // the stored set-up rather than a form that looks unsaved.
                setEditing(false);
                await act(bringOver);
              }}
              onCancel={pull ? () => setEditing(false) : null}
            />
          )}
        </>
      )}
    </section>
  );
};

interface SignupsStatusProps {
  pull: SignupsPullView;
  busy: boolean;
  onPull: () => void;
  onNightly: (next: boolean) => void;
  onDecide: (decision: EventDecision) => void;
  onEdit: () => void;
}

const SignupsStatus: React.FC<SignupsStatusProps> = ({ pull, busy, onPull, onNightly, onDecide, onEdit }) => {
  const tz = useTimezone();
  const counts = pull.last_counts;
  const undecided = pull.events.filter((event) => event.status === 'undecided').length;
  const canGoNightly = pull.nightly || pull.pulled_once;
  return (
    <div className="mt-1 space-y-4">
      <p className="text-theme-text-secondary text-sm wrap-anywhere">
        From {pull.mapping.table} in {pull.source_system}.{' '}
        {pull.last_run_at ? `Last read ${formatDateTime(pull.last_run_at, tz)}.` : 'Not read yet.'}
      </p>
      {pull.last_error && <p className="alert-danger">{pull.last_error}</p>}
      {counts && (
        <div className="space-y-2">
          <p className="text-theme-text-primary text-sm font-medium">
            {counts.new_signups === 0 ? 'Nothing was new.' : `${countOf(counts.new_signups, 'new sign-up')} recorded.`}
          </p>
          <SignupCounts counts={counts} />
        </div>
      )}
      {pull.events.length > 0 && (
        <div>
          <h3 className="text-theme-text-primary text-base font-semibold">Their upcoming events</h3>
          <p className="text-theme-text-secondary text-sm">
            {undecided > 0 && `${countOf(undecided, 'event')} without a clear match. Choose yours, or leave it out. `}A
            change takes effect the next time sign-ups are brought over. Answers already recorded stay where they are.
          </p>
          <OutsideEventList events={pull.events} choices={pull.event_choices} busy={busy} onDecide={onDecide} />
        </div>
      )}
      <div className="flex flex-wrap gap-3">
        <button type="button" className="btn-primary" disabled={busy} onClick={onPull}>
          {busy ? 'Working…' : 'Check for new sign-ups'}
        </button>
        <button type="button" className="btn-secondary" disabled={busy} onClick={onEdit}>
          Change set-up
        </button>
      </div>
      <div className="border-theme-surface-border flex items-start justify-between gap-4 border-t pt-4">
        <div className="min-w-0">
          <p className="text-theme-text-primary text-sm font-medium">Bring new sign-ups over every night</p>
          <p className="text-theme-text-secondary text-sm">
            {canGoNightly
              ? 'An answer a member already gave here is never changed.'
              : 'Available once you have brought the sign-ups over yourself.'}
          </p>
        </div>
        <SettingsToggle
          label="Bring new sign-ups over every night"
          checked={pull.nightly}
          disabled={busy || !canGoNightly}
          onChange={onNightly}
        />
      </div>
    </div>
  );
};
