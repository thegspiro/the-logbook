import { useCallback, useMemo } from 'react';
import { useSearchParams } from 'react-router';
import {
  STAFFING_TILE_PARAM_NAMES,
  parseStaffingTileFilter,
  type StaffingTileFilter,
} from '../utils/staffingTileFilter';

/** The dashboard tile's filter as the URL carries it, and how to drop it. */
export const useStaffingTileFilter = (): { filter: StaffingTileFilter | null; clear: () => void } => {
  const [searchParams, setSearchParams] = useSearchParams();

  // Keyed on the filter's own parameters: the tabs write others (the
  // calendar's date, the report view), and a new object for each of those
  // would reload a list whose filter had not changed.
  const key = STAFFING_TILE_PARAM_NAMES.map((name) => {
    const value = searchParams.get(name);
    return value === null ? '' : `${name}=${encodeURIComponent(value)}`;
  })
    .filter(Boolean)
    .join('&');
  const filter = useMemo(() => parseStaffingTileFilter(new URLSearchParams(key)), [key]);

  const clear = useCallback(() => {
    const next = new URLSearchParams(searchParams);
    for (const name of STAFFING_TILE_PARAM_NAMES) next.delete(name);
    setSearchParams(next, { replace: true });
  }, [searchParams, setSearchParams]);

  return { filter, clear };
};
