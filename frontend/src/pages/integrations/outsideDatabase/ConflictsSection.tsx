/**
 * Records that differ between the other application and The Logbook. Shown only
 * while one waits; The Logbook's stays as it is until somebody decides.
 */

import React, { useCallback, useEffect, useState } from 'react';
import toast from 'react-hot-toast';
import { LoadFailedNotice } from '../../../components/training/LoadFailedNotice';
import { outsideDatabaseService } from '../../../modules/integrations/services/outsideDatabaseApi';
import type { OutsideConflict, OutsideConflictList } from '../../../modules/integrations/types/outsideDatabase';
import { countOf } from '../../../utils/countOf';
import { formatDate } from '../../../utils/dateFormatting';
import { getErrorMessage } from '../../../utils/errorHandling';

interface ConflictsSectionProps {
  /** Changes after each pull, so the list is read again. */
  pulled: number;
}

const WHY: Record<OutsideConflict['reason'], string> = {
  changed: 'Changed there after it came over',
  gone: 'No longer there',
  answer_differs: 'Answered differently in each',
};

export const ConflictsSection: React.FC<ConflictsSectionProps> = ({ pulled }) => {
  const [list, setList] = useState<OutsideConflictList | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoadFailed(false);
    try {
      setList(await outsideDatabaseService.listConflicts());
    } catch {
      setLoadFailed(true);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load, pulled]);

  const settle = async (conflict: OutsideConflict, useTheirs: boolean) => {
    setBusy(conflict.id);
    setError(null);
    try {
      setList(await outsideDatabaseService.settleConflict(conflict.id, useTheirs));
      toast.success(useTheirs ? 'Changed in The Logbook' : "Kept The Logbook's");
    } catch (err: unknown) {
      setError(getErrorMessage(err, 'That did not work. Try again.'));
    } finally {
      setBusy(null);
    }
  };

  if (loadFailed) {
    return <LoadFailedNotice message="The differences could not be loaded." onRetry={() => void load()} />;
  }
  if (!list || (list.total === 0 && !error)) return null;

  return (
    <section className="card p-4 sm:p-6" aria-labelledby="outside-conflicts-heading">
      <h2 id="outside-conflicts-heading" className="text-theme-text-primary text-lg font-semibold">
        {list.total === 0 ? 'Nothing left to decide' : `${countOf(list.total, 'record')} to decide on`}
      </h2>
      <p className="text-theme-text-secondary mt-1 text-sm">
        The other application and The Logbook disagree on these. The Logbook&apos;s stays as it is until you decide. The
        IT Manager gets one email a day while any are open.
      </p>
      {error && (
        <p className="alert-danger mt-4" role="alert">
          {error}
        </p>
      )}
      <ul className="divide-theme-surface-border mt-3 divide-y">
        {list.conflicts.map((conflict) => (
          <li key={conflict.id} className="space-y-2 py-4">
            <div>
              <p className="text-theme-text-primary text-sm font-medium wrap-anywhere">
                {conflict.person} · {conflict.title}
                {conflict.on_date && `, ${formatDate(conflict.on_date)}`}
              </p>
              <p className="text-theme-text-secondary text-sm">{WHY[conflict.reason]}</p>
            </div>
            <dl className="grid gap-x-6 gap-y-2 text-sm sm:grid-cols-2">
              <Side name="The Logbook" values={conflict.ours} />
              <Side name="The other application" values={conflict.theirs} />
            </dl>
            {!conflict.can_use_theirs && (
              <p className="text-theme-text-secondary text-sm">
                If theirs is right, correct the hours in The Logbook first, then press the button.
              </p>
            )}
            <div className="flex flex-wrap gap-3">
              <button
                type="button"
                className="btn-secondary"
                disabled={busy !== null}
                aria-label={`Keep The Logbook's for ${conflict.person}, ${conflict.title}`}
                onClick={() => void settle(conflict, false)}
              >
                Keep The Logbook&apos;s
              </button>
              {conflict.can_use_theirs && (
                <button
                  type="button"
                  className="btn-secondary"
                  disabled={busy !== null}
                  aria-label={`${conflict.reason === 'gone' ? 'Record as not going' : 'Use theirs'} for ${conflict.person}, ${conflict.title}`}
                  onClick={() => void settle(conflict, true)}
                >
                  {conflict.reason === 'gone' ? 'Record as not going' : 'Use theirs'}
                </button>
              )}
            </div>
          </li>
        ))}
      </ul>
      {list.total > list.conflicts.length && (
        <p className="text-theme-text-secondary text-sm">
          The first {list.conflicts.length} are shown. More appear as you decide.
        </p>
      )}
    </section>
  );
};

const Side: React.FC<{ name: string; values: Record<string, string> }> = ({ name, values }) => {
  const entries = Object.entries(values);
  return (
    <div className="min-w-0">
      <dt className="text-theme-text-secondary">{name}</dt>
      <dd className="text-theme-text-primary wrap-anywhere">
        {entries.length === 0
          ? 'Nothing'
          : entries.map(([label, value]) => <p key={label}>{`${label}: ${value || '(blank)'}`}</p>)}
      </dd>
    </div>
  );
};
