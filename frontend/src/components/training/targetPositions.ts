/**
 * What a training program's Target Position can name.
 *
 * The fixed list is the one the program wizard has always offered, with the
 * built-in EMT and Paramedic seats added. Beside it
 * a department's own crew seats are offered (owner decision, 2026-12-11): a
 * program whose target position is a seat's value trains for that seat, which
 * is what lets its members take the training seat beside it on a shift. The
 * seats are read from the scheduling settings the app already loads — the
 * same `customPositions` every seat picker is built from — so there is no
 * second list to keep in step.
 */

import { useEffect, useState } from 'react';
import type { PositionOption } from '../../modules/scheduling/types/shiftSettings';
import { ensureShiftSettingsLoaded, getCachedShiftSettings } from '../../modules/scheduling/services/shiftSettingsApi';

export const TARGET_POSITIONS = [
  { value: 'probationary', label: 'Probationary' },
  { value: 'firefighter', label: 'Firefighter' },
  { value: 'driver_candidate', label: 'Driver Candidate' },
  { value: 'driver', label: 'Driver' },
  { value: 'officer', label: 'Officer' },
  { value: 'aic', label: 'AIC (Attendant in Charge)' },
  // Built-in crew seats a program can train for. The edit dialog took free
  // text before it became this select, and 'ems' was typed there.
  { value: 'ems', label: 'EMT' },
  { value: 'paramedic', label: 'Paramedic' },
] as const;

/**
 * The department's own seats, less any that spells one of the fixed target
 * positions: the fixed entry already stands for that value, and a select
 * cannot carry one value twice.
 */
const readDepartmentSeats = (): PositionOption[] => {
  const seats: PositionOption[] = [];
  for (const custom of getCachedShiftSettings().customPositions) {
    const value = custom.value.trim();
    if (!value || TARGET_POSITIONS.some((position) => position.value === value)) continue;
    if (seats.some((seat) => seat.value === value)) continue;
    seats.push({ value, label: custom.label.trim() || value });
  }
  return seats;
};

/**
 * The department's own seats, for a screen that offers or names a target
 * position. Starts from whatever is cached and settles once the settings have
 * loaded; a failed load leaves the fixed positions, which are correct, just
 * not complete.
 */
export function useDepartmentSeats(): PositionOption[] {
  const [seats, setSeats] = useState<PositionOption[]>(readDepartmentSeats);

  useEffect(() => {
    let cancelled = false;
    void ensureShiftSettingsLoaded()
      .then(() => {
        if (!cancelled) setSeats(readDepartmentSeats());
      })
      .catch(() => {
        /* keep what was cached */
      });
    return () => {
      cancelled = true;
    };
  }, []);

  return seats;
}

/** The label of the department seat a target position names, if it names one. */
export const departmentSeatLabel = (
  targetPosition: string | null | undefined,
  departmentSeats: PositionOption[]
): string | undefined => departmentSeats.find((seat) => seat.value === targetPosition)?.label;
