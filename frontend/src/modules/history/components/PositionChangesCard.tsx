/**
 * Ranks and offices that changed hands, waiting for their dates. Each date
 * starts as the day the change was made in the application, which is often not
 * the official one, and nothing is on a record until the Historian adds it.
 */
import React, { useEffect, useState } from 'react';
import { Link } from 'react-router';
import { ArrowRightLeft } from 'lucide-react';
import toast from 'react-hot-toast';
import { getErrorMessage } from '../../../utils/errorHandling';
import { historyService } from '../services/api';
import type { PositionChange, PositionChangeGroup } from '../types';
import { formatPartialDate } from '../utils/historyFormat';

const groupKey = (group: PositionChangeGroup): string => group.changes.map((c) => c.id).join('+');

export const PositionChangesCard: React.FC = () => {
  const [groups, setGroups] = useState<PositionChangeGroup[]>([]);
  const [error, setError] = useState<string | null>(null);

  const load = () =>
    historyService
      .listPositionChanges()
      .then((list) => {
        setGroups(list);
        setError(null);
      })
      .catch((err: unknown) => setError(getErrorMessage(err, 'Position changes could not be loaded.')));

  useEffect(() => {
    void load();
  }, []);

  if (groups.length === 0 && !error) return null;

  return (
    <section aria-labelledby="position-changes-heading" className="card mb-6 space-y-3 p-4">
      <h2
        id="position-changes-heading"
        className="text-theme-text-primary flex items-center gap-2 text-lg font-semibold"
      >
        <ArrowRightLeft className="h-5 w-5 shrink-0" aria-hidden="true" />
        Position changes to confirm{groups.length > 0 && ` (${groups.length})`}
      </h2>
      {error ? (
        <div role="alert" className="alert-danger rounded-md p-3 text-sm">
          <p>{error}</p>
          <button type="button" className="btn-secondary btn-sm mt-2 rounded-md" onClick={() => void load()}>
            Try again
          </button>
        </div>
      ) : (
        <>
          <p className="text-theme-text-secondary text-sm">
            These come from changes made to members&apos; ranks and positions. Correct a date if the official day was
            different. Nobody&apos;s access changes.
          </p>
          <ul className="divide-theme-surface-border divide-y">
            {groups.map((group) => (
              <li key={groupKey(group)} className="py-4 first:pt-0 last:pb-0">
                <ChangeForm group={group} onAnswered={setGroups} />
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
};

const about = (change: PositionChange, position: string): string => {
  const started = formatPartialDate(change.started_on, 'day', false);
  const parts = [];
  if (!change.asks_start) parts.push(started ? `${position} since ${started}` : `Was ${position}`);
  if (!change.person_id) parts.push('Has no history record yet, so a draft will be started');
  return parts.join('. ');
};

const ChangeForm: React.FC<{
  group: PositionChangeGroup;
  onAnswered: (remaining: PositionChangeGroup[]) => void;
}> = ({ group, onAnswered }) => {
  const [dates, setDates] = useState(() =>
    group.changes.map((c) => ({
      id: c.id,
      started_on: c.asks_start ? c.started_on : null,
      ended_on: c.asks_end ? c.ended_on : null,
    }))
  );
  const [saving, setSaving] = useState(false);

  const answer = async (send: () => Promise<PositionChangeGroup[]>, done: string, failed: string) => {
    setSaving(true);
    try {
      const remaining = await send();
      toast.success(done);
      onAnswered(remaining);
    } catch (err: unknown) {
      toast.error(getErrorMessage(err, failed));
    } finally {
      setSaving(false);
    }
  };

  const dateField = (change: PositionChange, field: 'started_on' | 'ended_on') => {
    const label = field === 'started_on' ? 'First day' : 'Last day';
    return (
      <label className="w-full sm:w-44">
        <span className="form-label">{label}</span>
        <input
          type="date"
          required
          aria-label={`${label} for ${change.member_name}`}
          className="form-input"
          value={dates.find((d) => d.id === change.id)?.[field] ?? ''}
          onChange={(e) =>
            setDates((current) =>
              current.map((d) => (d.id === change.id ? { ...d, [field]: e.target.value || null } : d))
            )
          }
        />
      </label>
    );
  };

  return (
    <form
      aria-label={`${group.name} changed`}
      className="space-y-3"
      onSubmit={(e) => {
        e.preventDefault();
        void answer(
          () => historyService.confirmPositionChanges(dates),
          'Added to history',
          'Could not add this change'
        );
      }}
    >
      <div>
        <h3 className="text-theme-text-primary font-semibold">{group.name}</h3>
        <p className="text-theme-text-secondary text-sm">Changed {formatPartialDate(group.changed_on, 'day', false)}</p>
      </div>
      {group.changes.map((change) => (
        <div key={change.id} className="flex flex-wrap items-end gap-3">
          <div className="min-w-0 flex-[1_1_14rem]">
            {change.person_id ? (
              <Link
                to={`/history/people/${change.person_id}?tab=positions`}
                className="touch-target-phone link-underline inline-flex items-center font-medium"
              >
                {change.member_name}
              </Link>
            ) : (
              <p className="text-theme-text-primary font-medium">{change.member_name}</p>
            )}
            <p className="text-theme-text-secondary text-sm">{about(change, group.name)}</p>
          </div>
          {change.asks_start && dateField(change, 'started_on')}
          {change.asks_end && dateField(change, 'ended_on')}
        </div>
      ))}
      <div className="flex flex-wrap gap-2">
        <button type="submit" className="btn-primary rounded-md px-4 py-2" disabled={saving}>
          Add to history
        </button>
        <button
          type="button"
          className="btn-secondary rounded-md px-4 py-2"
          disabled={saving}
          onClick={() =>
            void answer(
              () => historyService.dismissPositionChanges(group.changes.map((c) => c.id)),
              'Left out of the history',
              'Could not dismiss this change'
            )
          }
        >
          Don&apos;t record this
        </button>
      </div>
    </form>
  );
};
