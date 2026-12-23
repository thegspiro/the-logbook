import { useEffect, useState } from 'react';
import { medicalScreeningService } from '../services/api';
import type { ScreeningPosition } from '../types';
import { getErrorMessage } from '../../../utils/errorHandling';

/** The department's positions, read when the requirement form opens. */
export function useScreeningPositions(): { positions: ScreeningPosition[]; loading: boolean; error: string | null } {
  const [positions, setPositions] = useState<ScreeningPosition[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    medicalScreeningService
      .listPositions()
      .then((listed) => {
        if (!cancelled) setPositions(listed);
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
  }, []);

  return { positions, loading, error };
}
