/**
 * Stations a photo, document or article is linked to, chosen from the
 * department's station list. A retired station stays on a record that already
 * has it but is not offered again.
 */
import React, { useEffect, useState } from 'react';
import { X } from 'lucide-react';
import { historyListService } from '../services/api';
import type { HistoryListEntry, StationTag } from '../types';

interface StationPickerProps {
  value: StationTag[];
  onChange: (next: StationTag[]) => void;
  disabled?: boolean;
}

export const StationPicker: React.FC<StationPickerProps> = ({ value, onChange, disabled = false }) => {
  const [stations, setStations] = useState<HistoryListEntry[]>([]);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let cancelled = false;
    historyListService
      .list('stations')
      .then((list) => {
        if (!cancelled) setStations(list);
      })
      .catch(() => {
        if (!cancelled) setFailed(true);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const chosen = new Set(value.map((s) => s.station_id));
  const offered = stations.filter((s) => !chosen.has(s.id));

  return (
    <div className="space-y-2">
      {value.length > 0 && (
        <ul className="flex flex-wrap gap-2" aria-label="Linked stations">
          {value.map((station) => (
            <li
              key={station.station_id}
              className="bg-theme-surface-secondary text-theme-text-primary inline-flex items-center gap-1 rounded-full px-3 py-1 text-sm"
            >
              {station.name}
              <button
                type="button"
                className="btn-icon-sm touch-target-phone"
                aria-label={`Remove ${station.name}`}
                disabled={disabled}
                onClick={() => onChange(value.filter((s) => s.station_id !== station.station_id))}
              >
                <X className="h-3 w-3" aria-hidden="true" />
              </button>
            </li>
          ))}
        </ul>
      )}
      <label className="block">
        <span className="form-label">Add a station</span>
        <select
          value=""
          className="form-input"
          disabled={disabled || offered.length === 0}
          onChange={(e) => {
            const entry = stations.find((s) => s.id === e.target.value);
            if (entry) onChange([...value, { station_id: entry.id, name: entry.name }]);
          }}
        >
          <option value="">
            {failed
              ? 'The station list did not load'
              : offered.length === 0
                ? 'No more stations to add'
                : 'Choose a station'}
          </option>
          {offered.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </select>
      </label>
    </div>
  );
};
