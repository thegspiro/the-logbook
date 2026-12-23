import type { ApparatusOption, PositionSlot, ShiftTemplateRecord } from '../services/api';
import { resolveTemplatePositions } from '../services/api';

export interface NewShiftCrew {
  seats: PositionSlot[];
  /** Whose seat list the shift takes; null when neither names any. */
  from: 'template' | 'apparatus' | null;
  minStaffing: number | null;
}

/**
 * The seats and smallest crew a shift made from `template` will have.
 *
 * The template's own, when it names seats: that is what a pattern gives the
 * shifts it generates, and Create Shift gives the same one. A template with no
 * seats leaves both to the vehicle.
 */
export function newShiftCrew(
  template: ShiftTemplateRecord | undefined,
  apparatus: ApparatusOption | undefined
): NewShiftCrew {
  const templateSeats = resolveTemplatePositions(template?.positions);
  if (templateSeats.length > 0) {
    return {
      seats: templateSeats,
      from: 'template',
      minStaffing: template?.min_staffing || apparatus?.min_staffing || null,
    };
  }
  const vehicleSeats = apparatus?.positions ?? [];
  return {
    seats: vehicleSeats,
    from: vehicleSeats.length > 0 ? 'apparatus' : null,
    minStaffing: apparatus?.min_staffing || template?.min_staffing || null,
  };
}
