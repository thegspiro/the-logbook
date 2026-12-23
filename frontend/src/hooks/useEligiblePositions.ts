/**
 * Hook to fetch the current user's eligible shift positions.
 *
 * Optionally accepts a shift ID to scope eligibility to that shift's
 * defined positions and account for its open_to_all_members flag.
 */

import { useCallback, useEffect, useRef, useState } from 'react';

import { schedulingService } from '../modules/scheduling/services/api';
import { getErrorMessage } from '../utils/errorHandling';

interface UseEligiblePositionsResult {
  positions: string[];
  /**
   * The subset of `positions` with a seat still free on this shift — what a
   * picker should offer, since the seat cap refuses the rest. Falls back to
   * `positions` when the shift was not named or a backend predating the field
   * answered, so an older server behaves exactly as it did before.
   */
  openPositions: string[];
  isExcluded: boolean;
  loading: boolean;
  error: string | null;
  refetch: () => void;
}

export function useEligiblePositions(shiftId?: string): UseEligiblePositionsResult {
  const [positions, setPositions] = useState<string[]>([]);
  const [openPositions, setOpenPositions] = useState<string[]>([]);
  const [isExcluded, setIsExcluded] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Only the latest request may answer: a slow one for the shift shown before
  // would replace this shift's seats with the other's.
  const latest = useRef(0);

  const fetch = useCallback(() => {
    const request = ++latest.current;
    setLoading(true);
    setError(null);
    schedulingService
      .getEligiblePositions(shiftId)
      .then((data) => {
        if (request !== latest.current) return;
        setPositions(data.positions);
        setOpenPositions(data.open_positions ?? data.positions);
        setIsExcluded(data.is_excluded);
      })
      .catch((err: unknown) => {
        if (request !== latest.current) return;
        setError(getErrorMessage(err, 'Failed to load eligible positions'));
        setPositions([]);
        setOpenPositions([]);
      })
      .finally(() => {
        if (request === latest.current) setLoading(false);
      });
  }, [shiftId]);

  useEffect(() => {
    fetch();
  }, [fetch]);

  return { positions, openPositions, isExcluded, loading, error, refetch: fetch };
}
