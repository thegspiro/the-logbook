/**
 * The department's positions, for limiting a restricted event to them.
 *
 * Read from `GET /events/settings/position-options`, which needs
 * events.manage: only an event manager changes who a restricted event is for
 * (owner decision, 2026-12-19), so only they are offered the picker.
 */

import { useEffect, useState } from 'react';
import { eventService } from '../services/api';
import { getErrorMessage } from '../utils/errorHandling';
import type { EventPositionOption } from '../types/event';

export interface AudiencePositionsResult {
  positions: EventPositionOption[];
  loading: boolean;
  error: string | null;
  /** True once the list has been read; a saved id not on it is a position since removed. */
  loaded: boolean;
}

/** Loads the positions when `enabled` first becomes true. */
export function useAudiencePositions(enabled: boolean): AudiencePositionsResult {
  const [positions, setPositions] = useState<EventPositionOption[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    if (!enabled || loaded) return undefined;
    let cancelled = false;
    setLoading(true);
    setError(null);
    eventService
      .getFallbackPositionOptions()
      .then((options) => {
        if (cancelled) return;
        setPositions([...options].sort((a, b) => a.name.localeCompare(b.name)));
        setLoaded(true);
      })
      .catch((err: unknown) => {
        if (!cancelled) setError(getErrorMessage(err, 'Could not load positions.'));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [enabled, loaded]);

  return { positions, loading, error, loaded };
}
