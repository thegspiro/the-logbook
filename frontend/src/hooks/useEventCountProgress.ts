/**
 * A member's event count requirement progress, fetched once per member.
 *
 * Owned by the profile page rather than the card, because the page decides
 * whether its left column exists at all: a viewer whose only reason to see
 * that column is this card would otherwise never mount the card, and so
 * never ask whether there is anything to show.
 */

import { useCallback, useEffect, useState } from 'react';
import { complianceConfigService } from '../services/trainingServices';
import type { EventCountProgress } from '../types/training';

export interface EventCountProgressState {
  progress: EventCountProgress[];
  /** True once a read has failed; a later successful read clears it. */
  failed: boolean;
  retry: () => void;
}

export const useEventCountProgress = (userId: string | undefined, enabled: boolean): EventCountProgressState => {
  const [progress, setProgress] = useState<EventCountProgress[]>([]);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    setProgress([]);
    setFailed(false);
    if (!enabled || !userId) return undefined;
    let current = true;
    complianceConfigService
      .getMemberEventProgress(userId)
      .then((data) => {
        if (current) setProgress(Array.isArray(data) ? data : []);
      })
      .catch(() => {
        // Shown as a retryable error on the card, so a failed read is never
        // mistaken for a member with no requirements.
        if (current) setFailed(true);
      });
    return () => {
      current = false;
    };
  }, [userId, enabled, attempt]);

  const retry = useCallback(() => setAttempt((n) => n + 1), []);
  return { progress, failed, retry };
};
