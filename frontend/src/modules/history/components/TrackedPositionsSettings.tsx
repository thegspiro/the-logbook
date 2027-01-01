/** Which ranks, offices and committees History asks about when they change. */
import React, { useCallback, useEffect, useState } from 'react';
import toast from 'react-hot-toast';
import { SettingsToggle } from '../../../components/settings/SettingsToggle';
import { getErrorMessage } from '../../../utils/errorHandling';
import { historyService } from '../services/api';
import type { TrackedPosition, TrackedPositionKind } from '../types';

const GROUPS: { kind: TrackedPositionKind; label: string }[] = [
  { kind: 'rank', label: 'Ranks' },
  { kind: 'office', label: 'Offices' },
  { kind: 'committee', label: 'Committees' },
];

export const TrackedPositionsSettings: React.FC = () => {
  const [positions, setPositions] = useState<TrackedPosition[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setPositions(await historyService.listTrackedPositions());
      setError(null);
    } catch (err: unknown) {
      setError(getErrorMessage(err, 'Unable to load the positions.'));
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const toggle = async (position: TrackedPosition, isTracked: boolean) => {
    setSaving(position.id);
    try {
      await historyService.trackPosition(position.id, isTracked);
      setPositions((current) => current.map((p) => (p.id === position.id ? { ...p, is_tracked: isTracked } : p)));
    } catch (err: unknown) {
      toast.error(getErrorMessage(err, `Could not change ${position.name}`));
    } finally {
      setSaving(null);
    }
  };

  return (
    <section aria-labelledby="tracked-heading" className="card space-y-3 p-4">
      <h2 id="tracked-heading" className="text-theme-text-primary text-lg font-semibold">
        Positions to track
      </h2>
      <p className="text-theme-text-secondary text-sm">
        When one of these changes hands, History asks you to confirm the dates before anything is added to a
        member&apos;s record. One switched on asks about changes from then on.
      </p>
      {error && (
        <div role="alert" className="alert-danger rounded-md p-3 text-sm">
          <p>{error}</p>
          <button type="button" className="btn-secondary btn-sm mt-2 rounded-md" onClick={() => void load()}>
            Try again
          </button>
        </div>
      )}
      {GROUPS.map(({ kind, label }) => {
        const listed = positions.filter((p) => p.kind === kind);
        if (listed.length === 0) return null;
        return (
          <div key={kind}>
            <h3 className="text-theme-text-primary font-medium">{label}</h3>
            <ul className="divide-theme-surface-border divide-y">
              {listed.map((position) => (
                <li key={position.id} className="flex items-center justify-between gap-3 py-2">
                  <span className="text-theme-text-primary min-w-0">{position.name}</span>
                  <SettingsToggle
                    label={`Track ${position.name}`}
                    checked={position.is_tracked}
                    disabled={saving === position.id}
                    onChange={(next) => void toggle(position, next)}
                  />
                </li>
              ))}
            </ul>
          </div>
        );
      })}
    </section>
  );
};
